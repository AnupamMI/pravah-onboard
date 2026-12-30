import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { reviewSummary } from "@/lib/server/review";

export const maxDuration = 30;

// The AI summary for a 90-day review pack (HR or the joiner's manager). The pack itself is built in the browser
// from the shared snapshot with the same pure function (src/lib/review.ts).
const Body = z.object({ actorId: id, joinerId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => reviewSummary(b), { read: true });
}
