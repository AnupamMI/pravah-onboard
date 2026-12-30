import { z } from "zod";
import { COMMUTE_MODES } from "@/lib/circle";
import { answerIntro, circleModeration, createPost, getCircle, moderatePost, reportPost, saveProfile, sayHi } from "@/lib/server/circle";
import { handle, id, source } from "@/lib/server/http";

const text = (max: number) => z.string().max(max);
// Area level only: no field for an address, a location or a phone number exists, and .strict() refuses extra ones.
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), actorId: id, cohort: z.string().max(12).nullable().optional(), source }),
  z
    .object({
      action: z.literal("profile"),
      actorId: id,
      opted_in: z.boolean(),
      area_id: z.string().max(40).nullable(),
      area_text: text(60).nullable(),
      commute_mode: z.enum(COMMUTE_MODES).nullable(),
      hometown: text(60).nullable(),
      interests: z.array(text(30)).max(5),
      source,
    })
    .strict(),
  z.object({ action: z.literal("hi"), actorId: id, toId: id, source }),
  z.object({ action: z.literal("answer"), actorId: id, id: z.string().max(200), accept: z.boolean(), source }),
  z.object({ action: z.literal("post"), actorId: id, kind: z.enum(["flat", "thread", "reply"]), title: text(120).nullable().optional(), body: z.string().min(1).max(1000), parentId: z.string().max(60).nullable().optional(), source }).strict(),
  z.object({ action: z.literal("report"), actorId: id, postId: z.string().max(60), source }),
  z.object({ action: z.literal("moderate"), actorId: id, postId: z.string().max(60), op: z.enum(["hide", "restore"]), source }),
  z.object({ action: z.literal("moderation"), actorId: id, source }),
]);

export async function POST(req: Request) {
  return handle(req, Body, async (b) => {
    switch (b.action) {
      case "get":
        return getCircle(b);
      case "profile":
        return saveProfile(b);
      case "hi":
        return sayHi(b);
      case "answer":
        return answerIntro(b);
      case "post":
        return createPost(b);
      case "report":
        return reportPost(b);
      case "moderate":
        return moderatePost({ actorId: b.actorId, postId: b.postId, action: b.op, source: b.source });
      case "moderation":
        return circleModeration(b);
    }
  }, { read: (b) => b.action === "get" || b.action === "moderation" });
}
