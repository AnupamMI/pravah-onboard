// "AI did this for you" on the HR overview: counts and hours for the last 7 days. HR only, read-only.
import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { workSaved } from "@/lib/server/workSaved";

const Body = z.object({ actorId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => workSaved(b), { read: true });
}
