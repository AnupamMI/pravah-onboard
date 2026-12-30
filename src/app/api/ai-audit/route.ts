import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import { buildRunTraces, summariseCalls, type AiCallRow, type TraceMessage } from "@/lib/aiAudit";
import { realDay, usageSummary } from "@/lib/server/ai";
import { tracingStatus } from "@/lib/server/tracing";
import { getLlm } from "@/lib/server/llm";
import { getStore, loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

// HR's AI audit page: today's tiles, the recent calls (masked previews, roles only) and agent run traces. HR only.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  const snap = await loadSnapshot();
  if (snap.employees.find((e) => e.id === actorId)?.role !== "hr") return NextResponse.json({ error: "Only HR can see the AI audit" }, { status: 403 });
  const store = getStore();
  // ?summary=1: only today's tiles (the HR overview's AI core card) — no call list, no traces.
  if (new URL(req.url).searchParams.get("summary") === "1") {
    const calls = await store.all<AiCallRow>("ai_calls");
    return NextResponse.json({ ok: true, result: { summary: summariseCalls(calls, realDay()) } }, { headers: { "cache-control": "no-store" } });
  }
  const [calls, messages, usage, tracing] = await Promise.all([store.all<AiCallRow>("ai_calls"), store.all<TraceMessage>("agent_messages"), usageSummary(), tracingStatus(store)]);
  const full = getLlm("assistant");
  const small = getLlm("triage", "small");
  return NextResponse.json(
    {
      ok: true,
      result: {
        usage: { ...usage, provider: full.name, available: full.available, reason: full.reason ?? null, models: { full: full.model, small: small.model } },
        summary: summariseCalls(calls, realDay()),
        calls,
        runs: buildRunTraces(calls, messages),
        // "on" only when the last export succeeded; "error" with the masked reason.
        tracing,
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
