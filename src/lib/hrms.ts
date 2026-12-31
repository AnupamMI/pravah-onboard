// HRMS new-hire connector: one standard payload, and small adapters that map each platform's field names to it
// (Keka, Darwinbox, greytHR, BambooHR). Field names follow each platform's usual export / webhook shape; the demo
// never calls a real HRMS. Pure: no store, no secrets.
import { timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";

export const PLATFORMS = ["keka", "darwinbox", "greythr", "bamboohr", "standard"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = { keka: "Keka", darwinbox: "Darwinbox", greythr: "greytHR", bamboohr: "BambooHR", standard: "Standard payload" };
/** The env var holding the shared secret (set in Vercel; never logged or returned). */
export const HRMS_SECRET_ENV = "HRMS_WEBHOOK_SECRET";
export const HRMS_SECRET_HEADER = "x-hrms-secret";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "joiningDate must be YYYY-MM-DD");
export const StandardHire = z.object({
  externalId: z.string().trim().max(60).optional(),
  name: z.string().trim().min(2, "name is too short").max(60).regex(/^[\p{L}][\p{L} .'-]*$/u, "name: letters, spaces, . ' -"),
  email: z.string().trim().max(120).email("email is not valid"),
  department: z.string().trim().min(2).max(40),
  designation: z.string().trim().min(2).max(60),
  manager: z.string().trim().min(2, "manager (name or email) is required").max(120),
  joiningDate: isoDate,
  location: z.string().trim().min(2).max(60),
});
export type StandardHire = z.infer<typeof StandardHire>;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY or "11 Jan 2027" → YYYY-MM-DD (else returned as-is for the schema to reject). */
export function normaliseDate(v: unknown): string {
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[2].toLowerCase())) return `${m[3]}-${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return s;
}

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const joinName = (a: unknown, b: unknown) => [str(a), str(b)].filter(Boolean).join(" ") || undefined;

/** Each platform's field names → the standard payload (before validation). */
export const ADAPTERS: Record<Platform, (r: Raw) => Raw> = {
  // Keka: employee webhook (camelCase, reportsTo object).
  keka: (r) => ({
    externalId: str(r.employeeNumber),
    name: str(r.displayName) ?? joinName(r.firstName, r.lastName),
    email: str(r.email),
    department: str(r.department),
    designation: str(r.jobTitle),
    manager: str(obj(r.reportsTo).email) ?? str(obj(r.reportsTo).name),
    joiningDate: normaliseDate(r.joiningDate ?? r.dateOfJoining),
    location: str(r.location),
  }),
  // Darwinbox: snake_case, DD-MM-YYYY dates.
  darwinbox: (r) => ({
    externalId: str(r.employee_id),
    name: str(r.full_name) ?? joinName(r.first_name, r.last_name),
    email: str(r.company_email_id),
    department: str(r.department_name),
    designation: str(r.designation_name),
    manager: str(r.direct_manager_email) ?? str(r.reporting_manager_name),
    joiningDate: normaliseDate(r.date_of_joining),
    location: str(r.office_location),
  }),
  // greytHR: employeeNo, doj, reportingManager.
  greythr: (r) => ({
    externalId: str(r.employeeNo),
    name: str(r.name),
    email: str(r.email),
    department: str(r.department),
    designation: str(r.designation),
    manager: str(r.reportingManagerEmail) ?? str(r.reportingManager),
    joiningDate: normaliseDate(r.doj),
    location: str(r.location),
  }),
  // BambooHR: firstName/lastName, workEmail, supervisorEmail, hireDate.
  bamboohr: (r) => ({
    externalId: str(r.id) ?? str(r.employeeNumber),
    name: joinName(r.firstName, r.lastName),
    email: str(r.workEmail),
    department: str(r.department),
    designation: str(r.jobTitle),
    manager: str(r.supervisorEmail) ?? str(r.supervisor),
    joiningDate: normaliseDate(r.hireDate),
    location: str(r.location),
  }),
  standard: (r) => ({ ...r, joiningDate: normaliseDate(r.joiningDate) }),
};

export function toStandard(platform: Platform, raw: unknown): { ok: true; hire: StandardHire } | { ok: false; errors: string[] } {
  const mapped = ADAPTERS[platform](obj(raw));
  const p = StandardHire.safeParse(Object.fromEntries(Object.entries(mapped).filter(([, v]) => v !== undefined)));
  if (!p.success) return { ok: false, errors: p.error.issues.map((i) => `${i.path.join(".") || "payload"}: ${i.message}`) };
  return { ok: true, hire: p.data };
}

/** Constant-time comparison of the header against the configured secret (both hashed, so lengths can't leak). */
export function secretMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(given), h(expected));
}

/** HRMS department names → AceVector's. */
const DEPT_ALIASES: [RegExp, string][] = [
  [/^(tech(nology)?|engineering|eng|it & engineering|software)$/i, "Technology"],
  [/^(hr|human resources|people( ops| operations)?|people & culture)$/i, "HR"],
  [/^(cs|customer success|customer support|support|client success)$/i, "Customer Success"],
  [/^(product|product management)$/i, "Product"],
  [/^(ops|operations)$/i, "Operations"],
];
export const normaliseDepartment = (d: string) => DEPT_ALIASES.find(([re]) => re.test(d.trim()))?.[1] ?? d.trim();

/** Sample events (fictional) for tests and the "Simulate new hire" button. */
export const SAMPLE_EVENTS: Record<Exclude<Platform, "standard">, Raw> = {
  keka: { employeeNumber: "KEKA-1042", firstName: "Tara", lastName: "Fernandes", email: "tara.fernandes@acevector.example", department: "Engineering", jobTitle: "Software Engineer", reportsTo: { email: "rahul@acevector.example", name: "Rahul Verma" }, dateOfJoining: "2027-01-11", location: "Bengaluru" },
  darwinbox: { employee_id: "DBX-2201", full_name: "Ishaan Bose", company_email_id: "ishaan.bose@acevector.example", department_name: "Customer Success", designation_name: "CS Associate", direct_manager_email: "vikram@acevector.example", date_of_joining: "11-01-2027", office_location: "Gurugram" },
  greythr: { employeeNo: "GT-0377", name: "Meher Kulkarni", email: "meher.kulkarni@acevector.example", department: "Human Resources", designation: "Talent Acquisition Associate", reportingManager: "Ananya Sharma", doj: "11 Jan 2027", location: "Bengaluru" },
  bamboohr: { id: "BHR-88", firstName: "Aditya", lastName: "Rao", workEmail: "aditya.rao@acevector.example", department: "Product", jobTitle: "Associate Product Manager", supervisorEmail: "kavya@acevector.example", hireDate: "2027-01-11", location: "Bengaluru" },
};
