// HRMS new-hire webhook: POST ?platform=keka|darwinbox|greythr|bamboohr|standard with the platform's payload and the
// shared secret in the x-hrms-secret header (env HRMS_WEBHOOK_SECRET, set in Vercel; never logged or echoed).
// Bad secret → 401; not configured → 503; bad payload → 400 with the field errors; else the steps taken.
import { NextResponse } from "next/server";
import { HRMS_SECRET_ENV, HRMS_SECRET_HEADER, PLATFORM_LABEL, PLATFORMS, secretMatches, toStandard, type Platform } from "@/lib/hrms";
import { ActionError } from "@/lib/server/actions";
import { ingestNewHire, type HrmsEvent } from "@/lib/server/hrms";

export const maxDuration = 60;

export async function POST(req: Request) {
  const expected = process.env[HRMS_SECRET_ENV];
  if (!expected) return NextResponse.json({ error: "The HRMS connector isn't configured yet" }, { status: 503 });
  if (!secretMatches(req.headers.get(HRMS_SECRET_HEADER), expected)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const url = new URL(req.url);
  const platform = (url.searchParams.get("platform") ?? "standard").toLowerCase() as Platform;
  if (!PLATFORMS.includes(platform)) return NextResponse.json({ error: `Unknown platform; use one of ${PLATFORMS.join(", ")}` }, { status: 400 });
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  // Validate before touching the data: a bad payload changes nothing.
  const mapped = toStandard(platform, raw);
  if (!mapped.ok) return NextResponse.json({ error: `Invalid ${PLATFORM_LABEL[platform]} payload`, issues: mapped.errors }, { status: 400 });
  try {
    const ev = await ingestNewHire({ platform, raw });
    return NextResponse.json({ ok: true, result: { id: ev.id, joiner_id: ev.joiner_id, steps: ev.steps } });
  } catch (e) {
    const ev = (e as { event?: HrmsEvent }).event;
    if (e instanceof ActionError) return NextResponse.json({ error: e.message, ...(ev ? { steps: ev.steps } : {}) }, { status: e.status });
    console.error("hrms new-hire failed");
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
