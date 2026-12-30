// The suggested Ask Pravah questions (chips) per role, and the cache that makes them cost nothing live.
// A chip's answer is cached per person with the tool calls it used and a fingerprint of their results. It is served
// again only if re-running those tools (cheap, local, permission-checked for this person) gives the same data — so a
// cached answer is never stale, survives db:reset when the data matches, and is labelled "cached" like any other.
import { hashKey } from "../aiUsage";
import { normaliseQuestion } from "../triage";
import type { Role } from "../types";
import { callTool, type AssistantReply, type ToolCall } from "./offline";
import type { ToolCtx } from "./tools";

export const SUGGESTED: Record<Role, string[]> = {
  joiner: ["What should I complete this week?", "When is my POSH training due?", "Who do I ask about payroll?"],
  buddy: ["What do I owe my joiner this week?", "What's overdue that I own?", "Who do I ask about payroll?"],
  manager: ["Who needs attention?", "What's overdue in my team?", "What do I owe my joiners this week?"],
  hr: ["Where are the onboarding bottlenecks?", "Which compliance tasks are overdue?", "Who needs attention?"],
};

export const isSuggested = (role: Role, question: string) => SUGGESTED[role].some((q) => normaliseQuestion(q) === normaliseQuestion(question));

/** Role-level key for document answers (same for everyone with the role while the documents and the HR-approved FAQ
 *  don't change: a new FAQ answer gives a new key). */
export function answerKey(role: Role, documents: { id: string; version?: number | null; approved?: boolean | null }[], question: string, faq: { id: string; replied_at?: string }[] = []): string {
  const versions = documents.filter((d) => d.approved !== false).map((d) => `${d.id}@${d.version ?? 1}`).sort().join(",") + (faq.length ? `|faq:${faq.map((f) => `${f.id}@${f.replied_at ?? ""}`).sort().join(",")}` : "");
  return `answer:${role}:${hashKey(versions)}:${hashKey(normaliseQuestion(question))}`;
}

/** Per-person key for a suggested question. */
export const chipKey = (personId: string, question: string) => `chip:${personId}:${hashKey(normaliseQuestion(question))}`;

export interface ChipEntry {
  reply: AssistantReply;
  /** The tool calls the answer was based on (only those that succeeded). */
  calls: { name: string; args: unknown }[];
  fingerprint: string;
  /** Which model wrote it (shown in the AI log on a cache hit). */
  model: string | null;
}

/** Run the calls again for this person and hash what comes back (null if any fails or is no longer allowed). */
export function fingerprint(calls: { name: string; args: unknown }[], ctx: ToolCtx): string | null {
  const log: ToolCall[] = [];
  const results: unknown[] = [];
  for (const c of calls) {
    const out = callTool(c.name, c.args, ctx, log);
    if (!out.ok) return null;
    results.push(out.result);
  }
  return hashKey(JSON.stringify(results));
}

/** A cache entry for a fresh AI answer to a suggested question, or null if it shouldn't be cached. */
export function chipEntry(reply: AssistantReply, ctx: ToolCtx, model: string | null): ChipEntry | null {
  if (reply.mode !== "ai" || !reply.tools.length || !reply.tools.every((t) => t.ok)) return null;
  const calls = reply.tools.map((t) => ({ name: t.name, args: t.args }));
  const fp = fingerprint(calls, ctx);
  return fp ? { reply, calls, fingerprint: fp, model } : null;
}

/** The cached reply if the data behind it is unchanged, else null. */
export function chipHit(entry: ChipEntry | null, ctx: ToolCtx): AssistantReply | null {
  if (!entry) return null;
  return fingerprint(entry.calls, ctx) === entry.fingerprint ? entry.reply : null;
}
