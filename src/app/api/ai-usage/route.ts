import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import type { AiCallRow } from "@/lib/aiAudit";
import { getStore, loadSnapshot } from "@/lib/server/store";
import { usageSummary } from "@/lib/server/ai";
import { getLlm, modelHeadroom, setupModelName } from "@/lib/server/llm";

export const dynamic = "force-dynamic";

// HR's "AI usage" card: calls today vs the daily budget, cache hit rate, tokens, fallbacks, by feature — and each
// model's real headroom today (requests / tokens vs the free-tier limits) and which model answered last. No secrets.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  const snap = await loadSnapshot();
  if (snap.employees.find((e) => e.id === actorId)?.role !== "hr") return NextResponse.json({ error: "Only HR can see AI usage" }, { status: 403 });
  const full = getLlm("assistant");
  const small = getLlm("agents");
  const store = getStore();
  const calls = await store.all<AiCallRow>("ai_calls").catch(() => [] as AiCallRow[]);
  const last = calls.filter((c) => c.model && !c.cache_hit && (c.outcome === "ok" || c.outcome === "validated_reject")).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
  return NextResponse.json(
    {
      ok: true,
      result: {
        ...(await usageSummary()),
        provider: full.name,
        available: full.available,
        reason: full.reason ?? null,
        models: { full: full.model, small: small.model },
        headroom: await modelHeadroom(store),
        setupModel: setupModelName(),
        lastAnswer: last ? { model: last.model, at: last.at, feature: last.feature, note: last.fallback_reason } : null,
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
