// Morning briefs (every role) and skip-level talking points (the skip-level manager and HR; the joiner sees only
// that it's being prepared). "Send to me (demo)" records a simulated send: nothing leaves the app.
import { z } from "zod";
import { myMorningBrief, sendBriefToMe, skipLevelList, skipLevelPoints, skipLevelStatus } from "@/lib/server/briefs";
import { handle, id, source } from "@/lib/server/http";

const Body = z.object({ actorId: id, action: z.enum(["morning", "refresh", "send", "skip_list", "skip_points", "skip_refresh", "skip_status"]), joinerId: id.optional(), source });

export async function POST(req: Request) {
  return handle(
    req,
    Body,
    async (b) => {
      switch (b.action) {
        case "morning":
        case "refresh":
          return myMorningBrief({ actorId: b.actorId, refresh: b.action === "refresh" });
        case "send":
          return sendBriefToMe(b);
        case "skip_list":
          return skipLevelList(b);
        case "skip_status":
          return skipLevelStatus(b);
        default:
          return skipLevelPoints({ actorId: b.actorId, joinerId: b.joinerId ?? "", refresh: b.action === "skip_refresh" });
      }
    },
    { read: (b) => b.action === "skip_list" || b.action === "skip_status" },
  );
}
