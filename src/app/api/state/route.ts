import { NextResponse } from "next/server";
import { loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const t = performance.now();
    const snap = await loadSnapshot();
    // Server-Timing: how long reading the data took (visible in the browser's network panel).
    return NextResponse.json(snap, { headers: { "cache-control": "no-store", "server-timing": `db;dur=${(performance.now() - t).toFixed(0)}` } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Could not load data" }, { status: 500 });
  }
}
