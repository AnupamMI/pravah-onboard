// 2-minute document summaries (server). One LLM call per document version, cached in ai_cache (no expiry: a new
// version gets a new key). Cache first — so pre-generated summaries (npm run quiz:warm) cost nothing — then the LLM,
// then the rules fallback (first paragraphs).
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { parseJsonObject } from "@/lib/agents/insight";
import { rulesSummary, SUMMARY_SYSTEM_PROMPT, validateSummary, type DocSummary } from "@/lib/summary";
import type { DocumentRow } from "@/lib/types";
import { ActionError } from "./actions";
import { cacheGet, cacheSet } from "./ai";
import { getLlm } from "./llm";
import { getStore, type Store } from "./store";
import { llmReject } from "@/lib/llmReject";

export const summaryKey = (doc: Pick<DocumentRow, "id" | "version">) => `summary:${doc.id}:v${doc.version}`;

export interface SummaryResult {
  summary: DocSummary;
  cached: boolean;
  reason: string | null;
}

/** Generate (no cache read) — used by the route on a miss and by quiz:warm. Throws if the LLM output fails the checks. */
export async function generateSummary(doc: DocumentRow, llm: LlmProvider): Promise<DocSummary> {
  const res = await llm.chat(
    [
      { role: "system", content: SUMMARY_SYSTEM_PROMPT },
      { role: "user", content: `Document title: ${doc.title}\nDepartment: ${doc.department ?? "everyone"}\n<document>\n${doc.body}\n</document>` },
    ],
    [],
    { json: true, maxTokens: 1400, timeoutMs: 25_000 },
  );
  const s = validateSummary(doc, parseJsonObject(res.content));
  if (!s) throw llmReject(res, "The summary's quotes weren't found in the document");
  return s;
}

export async function documentSummary(docId: string, store: Store = getStore(), llm?: LlmProvider): Promise<SummaryResult> {
  const docs = await store.all<DocumentRow>("documents");
  const doc = docs.find((d) => d.id === docId && d.approved);
  if (!doc) throw new ActionError("Unknown document", 404);
  const key = summaryKey(doc);
  const hit = await cacheGet<DocSummary>(key, "summaries", store);
  if (hit) return { summary: hit, cached: true, reason: null };
  const model = llm ?? getLlm("summaries");
  if (!model.available) return { summary: rulesSummary(doc), cached: false, reason: model.reason ?? "No LLM key set" };
  try {
    const summary = await generateSummary(doc, model);
    await cacheSet(key, "summaries", summary, null, store);
    return { summary, cached: false, reason: null };
  } catch (e) {
    return { summary: rulesSummary(doc), cached: false, reason: (e as Error).message };
  }
}
