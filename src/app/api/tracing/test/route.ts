import { requestActor, resolveActorId } from "@/lib/server/auth/identity";
import { NextResponse } from "next/server";
import { z } from "zod";
import { sendTestTrace, tracingStatus } from "@/lib/server/tracing";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const dynamic = "force-dynamic";

const Body = z.object({ actorId: z.string().min(1), source: z.string().optional() });

// HR only: send one small test trace to Langfuse now (a fixed text — no person, no data) and report ok / the masked
// error. The result becomes the Control Room's tracing status.
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const store = getStore();
  const actor = await store.get<Employee>("employees", await resolveActorId(req, parsed.data.actorId).catch(() => ""));
  if (actor?.role !== "hr") return NextResponse.json({ error: "Only HR can send a test trace" }, { status: 403 });
  const status = await sendTestTrace(store);
  return NextResponse.json({ ok: true, result: { ok: status.state === "on", status } }, { headers: { "cache-control": "no-store" } });
}

export async function GET(req: Request) {
  const store = getStore();
  const actor = await store.get<Employee>("employees", await requestActor(req));
  if (actor?.role !== "hr") return NextResponse.json({ error: "Only HR can see the tracing status" }, { status: 403 });
  return NextResponse.json({ ok: true, result: await tracingStatus(store) }, { headers: { "cache-control": "no-store" } });
}
