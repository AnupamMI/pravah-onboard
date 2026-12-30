// Nightly demo reset — called by Vercel Cron (vercel.json: "0 22 * * *" UTC ≈ 3:30 AM IST; Vercel may run it any time
// within that hour). Protected: only a request with `Authorization: Bearer <CRON_SECRET>` runs it (Vercel Cron sends
// exactly that when the CRON_SECRET env var is set); without CRON_SECRET configured it never runs.
// It does what `npm run db:reset` does for the demo data (store.resetDemo → demo_reset(), one transaction), then runs
// the agents once, and checks the five brief joiners are back at 75 / 45 / 90 / 35 / 60.
import { NextResponse } from "next/server";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { demoSeed } from "@/data/seedPayload";
import { runAgents } from "@/lib/server/agents";
import { cronAuthorised } from "@/lib/server/cron";
import { getStore, loadSnapshot } from "@/lib/server/store";
import { joinerSummary } from "@/lib/views";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not set — the nightly reset is off" }, { status: 503 });
  if (!cronAuthorised(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const t0 = Date.now();
  const store = getStore();
  try {
    const reset = await store.resetDemo(demoSeed());
    const agents = await runAgents({ trigger: "demo_reset", actorId: "system", detail: "every night, after the reset" }, store);
    const snap = await loadSnapshot(store, { today: null });
    const progress = Object.fromEntries(Object.keys(EXPECTED_PROGRESS).map((id) => {
      const e = snap.employees.find((x) => x.id === id);
      return [id, e ? joinerSummary(snap, e).progress : null];
    }));
    const ok = Object.entries(EXPECTED_PROGRESS).every(([id, want]) => progress[id] === want);
    if (!ok) console.error("nightly reset: progress differs from the brief", progress);
    return NextResponse.json({ ok, reset, progress, agents: { run_id: agents.run_id, created: agents.created, drafts: agents.llm.drafts }, duration_ms: Date.now() - t0 }, { status: ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("nightly reset:", (e as Error).message);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
