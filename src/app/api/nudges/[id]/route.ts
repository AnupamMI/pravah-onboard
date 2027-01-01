import { after } from "next/server";
import { z } from "zod";
import { runAgents } from "@/lib/server/agents";
import { approveNudge, dismissNudge, editNudge, undoAutoApproval } from "@/lib/server/approvals";
import { REJECT_REASON_IDS } from "@/lib/learning";
import { handle, id, source } from "@/lib/server/http";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), actorId: id, text: z.string().min(1).max(1500).optional(), source }),
  z.object({ action: z.literal("edit"), actorId: id, text: z.string().min(1).max(1500), source }),
  // rejectReason: the one-click reason (optional; "other" when missing). Only "wrong_recommendation" counts against the strategy.
  z.object({ action: z.literal("dismiss"), actorId: id, reason: z.string().max(300).optional(), rejectReason: z.enum(REJECT_REASON_IDS).optional(), source }),
  // Undo an Autopilot approval (back to "proposed" for a person to decide); neutral unless the reason is a wrong recommendation.
  z.object({ action: z.literal("undo_auto"), actorId: id, rejectReason: z.enum(REJECT_REASON_IDS).optional(), source }),
]);

export async function POST(req: Request, ctx: RouteContext<"/api/nudges/[id]">) {
  const { id: nudgeId } = await ctx.params;
  return handle(req, Body, async (b) => {
    if (b.action === "edit") return editNudge({ ...b, nudgeId });
    if (b.action === "dismiss") return dismissNudge({ ...b, nudgeId });
    if (b.action === "undo_auto") return undoAutoApproval({ ...b, nudgeId });
    const res = await approveNudge({ ...b, nudgeId });
    // An applied plan change is a new state for that joiner: a small follow-up run for them only.
    if (res.applied) after(() => runAgents({ trigger: "plan_change", actorId: b.actorId, joinerIds: [res.employee_id], detail: "after approval" }).catch((e) => console.error("agent run", e)));
    return res;
  });
}
