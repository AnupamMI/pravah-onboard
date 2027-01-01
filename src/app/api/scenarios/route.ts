import { NextResponse } from "next/server";
import { requestActor } from "@/lib/server/auth/identity";
import { z } from "zod";
import { ActionError } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";
import { reviewScenario, scenarioBankForHr } from "@/lib/server/scenarios";

export const dynamic = "force-dynamic";

// HR › AI Control Room › Scenario bank. HR only (the page is also HR-only in src/proxy.ts). The bank holds the
// correct answers, so nobody else gets it — joiners only ever see approved scenarios inside an attempt, without answers.
export async function GET(req: Request) {
  const actorId = await requestActor(req); // ?actorId= in demo mode; the signed-in person with real login
  try {
    return NextResponse.json({ ok: true, result: await scenarioBankForHr(actorId) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ActionError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

const text = (max: number) => z.string().trim().min(1).max(max);
const Body = z.object({
  actorId: id,
  id,
  action: z.enum(["approve", "reject", "edit"]),
  edit: z
    .object({
      situation: text(420),
      question: text(200),
      options: z.array(z.object({ text: text(160), why: text(220) })).length(4),
      answer: z.number().int().min(0).max(3),
    })
    .optional(),
  source,
});

export async function POST(req: Request) {
  return handle(req, Body, (b) => reviewScenario(b));
}
