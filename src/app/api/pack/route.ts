// The pre-joining pack: list (scoped), generate ("Draft with AI" / regenerate), edit, approve, and the joiner's KRA
// confirmation. Writes go through src/lib/server/prejoinPack.ts (HR or the joiner's manager; the joiner confirms).
import { z } from "zod";
import { DRAFT_KINDS } from "@/lib/prejoinPack";
import { handle, id, source } from "@/lib/server/http";
import { approveDraft, confirmKra, editDraft, generatePack, listPack } from "@/lib/server/prejoinPack";

export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), actorId: id, joinerId: id, source }),
  z.object({ action: z.literal("generate"), actorId: id, joinerId: id, kind: z.enum(DRAFT_KINDS).optional(), source }),
  z.object({ action: z.literal("edit"), actorId: id, draftId: id, content: z.string().min(10).max(4000), source }),
  z.object({ action: z.literal("approve"), actorId: id, draftId: id, source }),
  z.object({ action: z.literal("confirm_kra"), actorId: id, joinerId: id, source }),
]);

export async function POST(req: Request) {
  return handle(
    req,
    Body,
    async (b) => {
      switch (b.action) {
        case "list":
          return listPack(b);
        case "generate":
          return generatePack({ actorId: b.actorId, joinerId: b.joinerId, kinds: b.kind ? [b.kind] : undefined, source: b.source });
        case "edit":
          return editDraft(b);
        case "approve":
          return approveDraft(b);
        case "confirm_kra":
          return confirmKra(b);
      }
    },
    { read: (b) => b.action === "list" },
  );
}
