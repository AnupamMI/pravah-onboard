import { AskBody } from "@/lib/anon";
import { askAnonymous } from "@/lib/server/anon";
import { handle } from "@/lib/server/http";

export const maxDuration = 30;

// Anonymous on purpose: AskBody has no actor, session or tab field (see src/lib/anon.ts).
export async function POST(req: Request) {
  return handle(req, AskBody, (b) => askAnonymous(b));
}
