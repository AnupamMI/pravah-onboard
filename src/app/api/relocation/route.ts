import { requestActor } from "@/lib/server/auth/identity";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { runAgents } from "@/lib/server/agents";
import { ActionError } from "@/lib/server/actions";
import { myRelocation, saveRelocation } from "@/lib/server/arrival";
import { handle, id, source } from "@/lib/server/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The joiner's own pre-joining relocation answer and kit. Server only: nobody else reads where a joiner lives.
export async function GET(req: Request) {
  try {
    const result = await myRelocation(await requestActor(req));
    return NextResponse.json({ ok: true, result }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = e instanceof ActionError ? e.status : 500;
    return NextResponse.json({ error: e instanceof ActionError ? e.message : "Something went wrong" }, { status });
  }
}

const Body = z.object({ actorId: id, current_city: z.string().max(60), relocating: z.boolean(), commute_minutes: z.number().int().min(0).max(240).nullable().optional(), source });

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const res = await saveRelocation(b);
    // The Journey agent may propose a buddy call about accommodation (approval needed); nothing is sent.
    after(() => runAgents({ trigger: "relocation", actorId: b.actorId, joinerIds: [b.actorId] }).catch((e) => console.error("agent run", e)));
    return res;
  });
}
