import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import { ActionError } from "@/lib/server/actions";
import { arrivalPatternsForHr, myArrivals } from "@/lib/server/arrival";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const dynamic = "force-dynamic";

// SIMULATED check-ins (in real life: the HRMS). A joiner gets their own times; HR gets department patterns only
// (thresholded, no names, no times); everyone else — managers and buddies included — gets 403.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  try {
    const actor = await getStore().get<Employee>("employees", actorId);
    const result = actor?.role === "hr" ? await arrivalPatternsForHr(actorId) : await myArrivals(actorId);
    return NextResponse.json({ ok: true, result }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = e instanceof ActionError ? e.status : 500;
    return NextResponse.json({ error: e instanceof ActionError ? e.message : "Something went wrong" }, { status });
  }
}
