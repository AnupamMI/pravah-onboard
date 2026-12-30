import { z } from "zod";
import { attentionInsights } from "@/lib/server/attentionInsights";
import { handle, id } from "@/lib/server/http";

export const maxDuration = 30;

const Body = z.object({ actorId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => attentionInsights(b), { read: true });
}
