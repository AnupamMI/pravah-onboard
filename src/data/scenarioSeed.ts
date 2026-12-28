// The scenario bank for the in-memory store (local runs and tests without Supabase): a snapshot of the bank that
// `npm run scenario:warm -- --export` wrote from the AI-generated rows. Like db:reset on Supabase, it is marked as
// approved by HR (Meera) at demo setup — recorded as a SEED approval (review_source "seed"), never as a person's check.
import type { ScenarioRow } from "@/lib/scenarios";
import BANK from "./scenarioBank.json";

export const SEED_APPROVER = "emp_meera";

type Exported = Pick<ScenarioRow, "id" | "doc_id" | "set_no" | "situation" | "question" | "options" | "answer" | "model" | "created_at" | "edited"> & Partial<Pick<ScenarioRow, "ai_review" | "ai_review_reason" | "ai_review_model">>;

export function seedApproved<T extends Partial<ScenarioRow>>(row: T, at: string): T & Pick<ScenarioRow, "status" | "review_source" | "reviewed_by" | "reviewed_at"> {
  return { ...row, status: "approved", review_source: "seed", reviewed_by: SEED_APPROVER, reviewed_at: at };
}

export function seedScenarioBank(at: string = new Date().toISOString()): ScenarioRow[] {
  // Failed by the AI reviewer → stays a draft with its reason (never shown to joiners), like db:reset.
  return (BANK as Exported[]).map((r) => {
    const row = { ...r, edited: !!r.edited, edited_by: null, edited_at: null, ai_review: r.ai_review ?? null, ai_review_reason: r.ai_review_reason ?? null, ai_review_model: r.ai_review_model ?? null };
    return r.ai_review === "fail" ? { ...row, status: "draft" as const, review_source: null, reviewed_by: null, reviewed_at: null } : seedApproved(row, at);
  });
}
