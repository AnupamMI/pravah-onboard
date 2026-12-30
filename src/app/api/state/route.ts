import { NextResponse } from "next/server";
import { viewerFor } from "@/lib/eventScope";
import { scopeSnapshot } from "@/lib/snapshotScope";
import { previewFromCookieHeader } from "@/lib/server/preview";
import { loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const t = performance.now();
    // The time-slider preview is this browser's own (its cookie): the snapshot is computed for that date, here.
    const full = await loadSnapshot(undefined, { today: previewFromCookieHeader(req.headers.get("cookie")) });
    // Scoped to the viewer here, on the server (src/lib/snapshotScope.ts): a joiner's browser never receives other
    // joiners' rows, proposals addressed to their manager or HR, agent runs or admin events. `stamp` (the newest event
    // id overall, no content) still tells every page that something changed, so boards like Joiner Circle refresh.
    const snap = scopeSnapshot(full, viewerFor("", new URL(req.url).searchParams.get("as")));
    // Server-Timing: how long reading the data took (visible in the browser's network panel).
    return NextResponse.json(snap, { headers: { "cache-control": "no-store", "server-timing": `db;dur=${(performance.now() - t).toFixed(0)}` } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Could not load data" }, { status: 500 });
  }
}
