// "Recommended for you": the viewer's own (joiner), their joiners' (manager) or everyone's (HR). Read-only.
import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { recommendations } from "@/lib/server/recommendations";

export const maxDuration = 30;

const Body = z.object({ actorId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => recommendations(b), { read: true });
}
