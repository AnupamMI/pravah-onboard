// Exit letters (relieving + experience): templates with {{placeholders}}, filled from the joiner's record, numbered,
// frozen at issue and checkable on /verify. Pure — shared by the server, the HR preview and the joiner's download.
// Ported (copied, then adapted) from the hr-workflow-engine document module: fillTemplate, CTC masking, nextRefNo and
// the letter parts. Every letter is a SAMPLE from a fictional issuer — never a real company's letterhead.
import { addDays, diffDays, formatDate, formatLongDate } from "./dates";
import type { Employee, ExitRecord } from "./types";

export type LetterType = "relieving_letter" | "experience_letter";
export const LETTER_TYPES: LetterType[] = ["relieving_letter", "experience_letter"];
export const LETTER_LABEL: Record<LetterType, string> = { relieving_letter: "Relieving letter", experience_letter: "Experience letter" };

/** Letters are issued by a fictional company: a letter naming a real employer could be passed off as genuine. */
export const LETTER_ISSUER = { name: "Pravah Demo Company", code: "PDC", note: "Fictional sample company · not a real document" } as const;
export const SIGNATORY = "Authorised signatory (sample)";

export interface LetterTemplate {
  title: string;
  body: string;
}

export const DEFAULT_LETTER_TEMPLATES: Record<LetterType, LetterTemplate> = {
  relieving_letter: {
    title: "Relieving letter",
    body: `Dear {{name}},

This is to confirm that you have been relieved from your duties as {{role}} in the {{department}} team at {{company}} with effect from the close of business on {{lastDay}}.

You joined us on {{joinedOn}}. All dues will be settled as per company policy.

We thank you for your contributions and wish you the very best.`,
  },
  experience_letter: {
    title: "Experience letter",
    body: `To whom it may concern,

This is to certify that {{name}} (employee ID {{employeeId}}) worked with {{company}} as {{role}} in the {{department}} team from {{joinedOn}} to {{lastDay}}.

During this time {{name}} carried out the assigned responsibilities with sincerity and professionalism.

We wish {{name}} every success in the future.`,
  },
};

export const PLACEHOLDERS: { key: string; label: string }[] = [
  { key: "name", label: "Employee name" },
  { key: "employeeId", label: "Employee ID" },
  { key: "role", label: "Job title" },
  { key: "department", label: "Department" },
  { key: "company", label: "Company (fictional)" },
  { key: "joinedOn", label: "Joining date" },
  { key: "lastDay", label: "Last working day" },
  { key: "date", label: "Date of issue" },
  { key: "refNo", label: "Reference number" },
];

/** Replace {{key}} with its value. Unknown keys stay in place and are listed, so HR can spot a typo before issuing. */
export function fillTemplate(body: string, vars: Record<string, string>): { text: string; unknown: string[] } {
  const unknown = new Set<string>();
  const text = body.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (m, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key];
    unknown.add(key);
    return m;
  });
  return { text, unknown: [...unknown] };
}

/** CTC with only the leading lakhs digits shown, e.g. ₹18,XX,XXX per year. A full salary never appears on a letter. */
export function maskCTC(amount: number): string {
  const full = Math.round(amount).toLocaleString("en-IN");
  const [head, ...rest] = full.split(",");
  return `₹${[head, ...rest.map((g) => g.replace(/\d/g, "X"))].join(",")} per year`;
}

/** Next reference number for the year, e.g. PDC/HR/2026/0012 (one more than the highest used that year). */
export function nextRefNo(usedRefs: string[], year: string): string {
  const prefix = `${LETTER_ISSUER.code}/HR/${year}/`;
  const max = usedRefs.filter((r) => r.startsWith(prefix)).reduce((m, r) => Math.max(m, Number(r.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

export function letterVars(joiner: Employee, exit: Pick<ExitRecord, "last_day">, issuedOn: string, refNo: string): Record<string, string> {
  return {
    name: joiner.name,
    employeeId: joiner.id.replace(/^emp_/, "").toUpperCase(),
    role: joiner.designation,
    department: joiner.department,
    company: LETTER_ISSUER.name,
    joinedOn: joiner.joining_date ? formatLongDate(joiner.joining_date) : "—",
    lastDay: exit.last_day ? formatLongDate(exit.last_day) : "—",
    date: formatLongDate(issuedOn),
    refNo,
  };
}

/**
 * Can this letter be issued today? Only for someone leaving (not "not joining"), and the relieving letter only AFTER
 * the last working day (it confirms they were relieved). The experience letter may be prepared before it.
 */
export function letterProblem(type: LetterType, exit: Pick<ExitRecord, "kind" | "last_day" | "status"> | null, today: string): string | null {
  if (!exit || exit.status !== "active" || exit.kind !== "leaving" || !exit.last_day) return "Letters are issued only for someone who is leaving (with a last working day).";
  if (type === "relieving_letter" && today <= exit.last_day)
    return `The relieving letter can be issued only after the last working day (${formatDate(exit.last_day)}) — from ${formatDate(addDays(exit.last_day, 1))}, in ${diffDays(today, exit.last_day) + 1} day${diffDays(today, exit.last_day) + 1 === 1 ? "" : "s"}.`;
  return null;
}

/** The issued letter as stored (the text is frozen: later template changes never alter it). */
export interface IssuedLetter {
  id: string;
  employee_id: string;
  type: LetterType;
  ref_no: string;
  verification_code: string;
  title: string;
  body: string;
  issued_at: string;
  issued_by: string;
  issuer: string;
  signer: string;
}

export const letterId = (employeeId: string, type: LetterType) => `${employeeId}__${type}`;

/** Everything a letter shows, in one place, so the on-screen preview and the PDF always match. */
export interface LetterParts {
  company: string;
  note: string;
  refNo: string;
  date: string;
  title: string;
  paragraphs: string[];
  signatory: string;
  signer: string;
  verificationCode: string;
}

export function letterParts(l: Pick<IssuedLetter, "ref_no" | "issued_at" | "title" | "body" | "verification_code" | "issuer" | "signer">): LetterParts {
  return {
    company: l.issuer,
    note: LETTER_ISSUER.note,
    refNo: l.ref_no,
    date: formatLongDate(l.issued_at.slice(0, 10)),
    title: l.title,
    paragraphs: l.body.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean),
    signatory: SIGNATORY,
    signer: l.signer,
    verificationCode: l.verification_code,
  };
}

/** "Tara Joshi" → "T*** J***": what /verify shows about the person, and nothing more. */
export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0].toUpperCase()}***`)
    .join(" ");
}

/** Codes look like 7KQ3-PX9M: 8 characters from an alphabet without 0/O and 1/I. */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const normaliseCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");
