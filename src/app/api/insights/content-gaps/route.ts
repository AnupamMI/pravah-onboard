import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import { ActionError } from "@/lib/server/actions";
import { withAiContext } from "@/lib/server/audit";
import { contentGaps } from "@/lib/server/insights";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// HR only: knowledge-check answers stay on the server; this returns per-question miss rates, never answers by person.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  try {
    return NextResponse.json({ ok: true, result: await withAiContext({ actorId }, () => contentGaps({ actorId })) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ActionError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
