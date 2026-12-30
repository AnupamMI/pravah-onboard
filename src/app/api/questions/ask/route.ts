import { AskBody } from "@/lib/anon";
import { askAnonymousThrottled } from "@/lib/server/anon";
import { handle } from "@/lib/server/http";

export const maxDuration = 30;

// Anonymous on purpose: AskBody has no actor, session or tab field (see src/lib/anon.ts). The network address is
// read only for the daily throttle (a database counter keyed by a daily-salted HMAC; the address itself is never stored or logged — the
// hosting platform's request logs are outside the app, see README).
export async function POST(req: Request) {
  const address = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
  return handle(req, AskBody, (b) => askAnonymousThrottled(b, address));
}
