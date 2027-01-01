import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import { ActionError } from "@/lib/server/actions";
import { hrQuestions } from "@/lib/server/anon";

export const dynamic = "force-dynamic";

// HR's anonymous-question queue. Not part of /api/state: unanswered questions never go to every browser.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  try {
    return NextResponse.json({ ok: true, result: await hrQuestions({ actorId }) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ActionError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
