import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyLetterCode } from "@/lib/server/letters";
import { handle } from "@/lib/server/http";

const Body = z.object({ code: z.string().min(4).max(20) });

// Public: anyone holding a letter can check its code. Answers only valid / type / date / issuer / masked name.
// A small per-address limit makes guessing codes impractical (40-bit HMAC codes, 20 tries a minute).
const WINDOW_MS = 60_000;
const MAX = 20;
const g = globalThis as unknown as { __verifyHits?: Map<string, number[]> };

export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const hits = (g.__verifyHits ??= new Map<string, number[]>());
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t: number) => now - t < WINDOW_MS);
  if (recent.length >= MAX) return NextResponse.json({ error: "Too many checks — try again in a minute" }, { status: 429 });
  hits.set(ip, [...recent, now]);
  if (hits.size > 5000) hits.clear();
  return handle(req, Body, async (b) => verifyLetterCode(b.code), { read: true });
}
