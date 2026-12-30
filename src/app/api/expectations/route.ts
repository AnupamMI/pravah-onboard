import { z } from "zod";
import { expectationCheck } from "@/lib/server/expectations";
import { handle, id } from "@/lib/server/http";

export const maxDuration = 30;

const Body = z.object({ actorId: id, joinerId: id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => expectationCheck(b), { read: true });
}
