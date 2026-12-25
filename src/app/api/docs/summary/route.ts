import { documentSummary } from "@/lib/server/summary";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[a-z0-9_]{2,64}$/.test(id)) return Response.json({ error: "Unknown document" }, { status: 400 });
  try {
    return Response.json(await documentSummary(id));
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return Response.json({ error: (e as Error).message }, { status });
  }
}
