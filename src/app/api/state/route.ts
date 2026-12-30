import { NextResponse } from "next/server";
import { viewerFor, visibleEvents } from "@/lib/eventScope";
import { loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const t = performance.now();
    const full = await loadSnapshot();
    // Activity events are scoped to the viewer here, on the server: a joiner's browser never receives agent runs,
    // admin actions or anyone else's events. `stamp` (the newest event id overall, no content) still tells every page
    // that something changed, so boards like Joiner Circle refresh for everyone.
    const viewer = viewerFor("", new URL(req.url).searchParams.get("as"));
    const snap = { ...full, events: visibleEvents(full, viewer), stamp: full.events[0]?.id ?? null };
    // Server-Timing: how long reading the data took (visible in the browser's network panel).
    return NextResponse.json(snap, { headers: { "cache-control": "no-store", "server-timing": `db;dur=${(performance.now() - t).toFixed(0)}` } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Could not load data" }, { status: 500 });
  }
}
