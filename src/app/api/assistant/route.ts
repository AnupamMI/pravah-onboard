// Ask the assistant. The asking person is resolved on the server; tools are scoped to their role there.
// Read-only: the assistant never writes, sends or approves anything.
import { NextResponse } from "next/server";
import { z } from "zod";
import { runAssistant } from "@/lib/assistant/run";
import { ActionError } from "@/lib/server/actions";
import { handle, id } from "@/lib/server/http";
import { getLlm } from "@/lib/server/llm";
import { loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const Body = z.object({
  actorId: id,
  question: z.string().trim().min(2, "Ask a question").max(500),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(12).default([]),
});

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const snap = await loadSnapshot();
    const me = snap.employees.find((e) => e.id === b.actorId);
    if (!me) throw new ActionError("Unknown person", 404);
    return runAssistant(b.question, b.history, { snap, me }, getLlm());
  });
}

/** Which provider is active (no secrets): lets the UI show "AI offline" before the first question. */
export async function GET() {
  const llm = getLlm();
  return NextResponse.json({ provider: llm.name, model: llm.model, available: llm.available, reason: llm.reason ?? null });
}
