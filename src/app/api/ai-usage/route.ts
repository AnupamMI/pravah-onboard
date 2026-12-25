import { NextResponse } from "next/server";
import { loadSnapshot } from "@/lib/server/store";
import { usageSummary } from "@/lib/server/ai";
import { getLlm } from "@/lib/server/llm";

export const dynamic = "force-dynamic";

// HR's "AI usage" card: calls today vs the daily limit, cache hit rate, tokens, fallbacks, by feature. No secrets.
export async function GET(req: Request) {
  const actorId = new URL(req.url).searchParams.get("actorId") ?? "";
  const snap = await loadSnapshot();
  if (snap.employees.find((e) => e.id === actorId)?.role !== "hr") return NextResponse.json({ error: "Only HR can see AI usage" }, { status: 403 });
  const full = getLlm("assistant");
  const small = getLlm("triage", "small");
  return NextResponse.json(
    { ok: true, result: { ...(await usageSummary()), provider: full.name, available: full.available, reason: full.reason ?? null, models: { full: full.model, small: small.model } } },
    { headers: { "cache-control": "no-store" } },
  );
}
