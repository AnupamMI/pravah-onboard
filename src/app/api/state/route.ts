import { NextResponse } from "next/server";
import { loadSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await loadSnapshot(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Could not load data" }, { status: 500 });
  }
}
