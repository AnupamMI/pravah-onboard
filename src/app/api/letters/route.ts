import { z } from "zod";
import { issueLetter, listLetters, previewLetter } from "@/lib/server/letters";
import { handle, id, source } from "@/lib/server/http";

const type = z.enum(["relieving_letter", "experience_letter"]);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), actorId: id }),
  z.object({ action: z.literal("preview"), actorId: id, employeeId: id, type, body: z.string().max(4000).nullable().optional() }),
  z.object({ action: z.literal("issue"), actorId: id, employeeId: id, type, body: z.string().max(4000).nullable().optional(), source }),
]);

// Letters: the joiner sees their own, HR all, nobody else. Preview and issue are HR only; issuing is one atomic write.
export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    if (b.action === "list") return { letters: await listLetters(b.actorId) };
    if (b.action === "preview") return previewLetter(b);
    return issueLetter(b);
  }, { read: (b) => b.action !== "issue" });
}
