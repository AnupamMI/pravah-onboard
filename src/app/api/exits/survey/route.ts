import { after } from "next/server";
import { z } from "zod";
import { runAgents } from "@/lib/server/agents";
import { submitExitSurvey } from "@/lib/server/exits";
import { handle, id, source } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z.object({ actorId: id, answers: z.record(z.string(), z.unknown()), source });

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    const res = await submitExitSurvey(b);
    // Analyst: compare the new survey's themes with the leaver's onboarding signals (rules) → "what we can fix".
    // A full run, not one scoped to this person: the learning loop is about the process, never about who answered.
    after(() => runAgents({ trigger: "exit_survey", actorId: "system" }).catch((e) => console.error("agent run", e)));
    return res;
  });
}
