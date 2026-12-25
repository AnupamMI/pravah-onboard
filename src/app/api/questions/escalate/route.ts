import { z } from "zod";
import { handle, id } from "@/lib/server/http";
import { escalateAnonymous } from "@/lib/server/anon";

// "Send it to HR anyway" after an AI answer. Only the question's own random id — still no asker.
const Body = z.object({ id });

export async function POST(req: Request) {
  return handle(req, Body, (b) => escalateAnonymous(b));
}
