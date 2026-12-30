// The time slider: a per-browser preview. It sets (or clears) this browser's preview cookie — the shared clock never
// moves, so other people using the demo keep seeing the demo date. Snapshots for this browser are then computed for the
// previewed date on the server (loadSnapshot), and writes are refused until it goes back to today.
// TIME_SLIDER_MODE=shared (server env, for a local run or a presenter's own deployment) restores the old behaviour —
// the slider moves the shared clock for everyone — so the live-change playbook can write at another date.
import { NextResponse } from "next/server";
import { z } from "zod";
import { DEMO_TODAY } from "@/data/constants";
import { PREVIEW_COOKIE, PREVIEW_MAX_AGE_S, validPreviewDate } from "@/lib/preview";
import { setClock } from "@/lib/server/actions";
import { handle, id, source } from "@/lib/server/http";
import { clockToday } from "@/lib/server/preview";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const Body = z.object({
  actorId: id,
  // "reset" goes back to the demo date (ends the preview).
  today: z.union([z.literal("reset"), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")]),
  source,
});

export async function POST(req: Request) {
  if (process.env.TIME_SLIDER_MODE?.trim() === "shared") return handle(req, Body, (b) => setClock({ ...b, today: b.today === "reset" ? DEMO_TODAY : b.today }), { read: true });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  const clock = await clockToday(getStore());
  const wanted = parsed.data.today === "reset" ? null : validPreviewDate(parsed.data.today);
  if (parsed.data.today !== "reset" && !wanted) return NextResponse.json({ error: "That date is outside the demo" }, { status: 400 });
  const preview = wanted && wanted !== clock ? wanted : null;
  const res = NextResponse.json({ ok: true, result: { today: preview ?? clock, preview: preview ? { clock } : null } }, { headers: { "cache-control": "no-store" } });
  if (preview) res.cookies.set(PREVIEW_COOKIE, preview, { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: PREVIEW_MAX_AGE_S });
  else res.cookies.set(PREVIEW_COOKIE, "", { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 0 });
  return res;
}
