// The brief's data, as checks: each joiner's story (besides the exact percentages) and AceVector's 22 reference
// activities on every plan. Shared by `npm run check:progress` (live) and the tests (seed). Pure.
import { ACTIVITY_KEYS } from "@/data/plan";
import { diffDays } from "./dates";
import type { Feedback, Task } from "./types";

export interface BriefCheck {
  joiner: string;
  label: string;
  ok: boolean;
}

export function briefChecks(tasks: Task[], feedback: Feedback[], today: string): BriefCheck[] {
  const st = (j: string, k: string) => tasks.find((t) => t.id === `emp_${j}__${k}`)?.status ?? "missing";
  const out: BriefCheck[] = [];
  const add = (joiner: string, label: string, ok: boolean) => out.push({ joiner, label, ok });
  add("aarav", "technical training done", st("aarav", "job_training") === "completed");
  add("aarav", "manager feedback pending", !feedback.some((f) => f.employee_id === "emp_aarav" && f.kind === "manager_note"));
  add("priya", "job training in progress", st("priya", "job_training") === "in_progress");
  add("priya", "role shadowing in progress", st("priya", "role_shadowing") === "in_progress");
  const m90 = tasks.find((t) => t.id === "emp_rohan__milestone90");
  add("rohan", "90-day review approaching (within 7 days, not done)", !!m90 && m90.status !== "completed" && diffDays(today, m90.due_date) >= 0 && diffDays(today, m90.due_date) <= 7);
  add("sneha", "POSH & PII pending", st("sneha", "posh_pii") !== "completed");
  add("sneha", "business orientation pending", st("sneha", "business_orientation") !== "completed");
  add("kabir", "customer training done", st("kabir", "job_training") === "completed");
  add("kabir", "product training done", st("kabir", "cs_product") === "completed");
  add("kabir", "functional business overview pending", st("kabir", "functional_overview") === "not_started");
  for (const j of ["aarav", "priya", "rohan", "sneha", "kabir"]) add(j, "all 22 reference activities in the plan", ACTIVITY_KEYS.every((k) => st(j, k) !== "missing"));
  return out;
}
