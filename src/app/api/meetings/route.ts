// Meetings: postpone (a request — the Follow-up agent drafts the reschedule for approval) or mark done.
// Writes are refused while this browser previews another date (handle → 409 with the preview note).
import { z } from "zod";
import { handle, id, source } from "@/lib/server/http";
import { markMeetingDone, postponeMeeting } from "@/lib/server/meetings";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("postpone"),
    actorId: id,
    meetingId: id,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM"),
    reason: z.string().trim().min(3, "Add a short reason").max(140),
    source,
  }),
  z.object({ action: z.literal("done"), actorId: id, meetingId: id, source }),
]);

export async function POST(req: Request) {
  return handle(req, Body, (b) => (b.action === "postpone" ? postponeMeeting(b) : markMeetingDone(b)));
}
