import { requestActor } from "@/lib/server/auth/identity";
import { withAiContext } from "@/lib/server/audit";
import { documentSummary } from "@/lib/server/summary";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const id = params.get("id") ?? "";
  const actorId = (await requestActor(req)) || null; // only for the audit's role; the session's with real login
  if (!/^[a-z0-9_]{2,64}$/.test(id)) return Response.json({ error: "Unknown document" }, { status: 400 });
  try {
    return Response.json(await withAiContext({ actorId: actorId && /^[a-z0-9_]{2,64}$/.test(actorId) ? actorId : null }, () => documentSummary(id)));
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return Response.json({ error: (e as Error).message }, { status });
  }
}
