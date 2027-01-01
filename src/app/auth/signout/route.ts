// Sign out (real login): ends the Supabase session and clears its cookies, then back to /login.
import { NextResponse } from "next/server";
import { authClient } from "@/lib/server/auth/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const pending: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const client = await authClient(req, (set) => pending.push(...set));
  await client?.auth.signOut().catch(() => undefined);
  const res = NextResponse.redirect(new URL("/login", req.url), { status: 303 });
  for (const c of pending) res.cookies.set(c.name, c.value, c.options);
  return res;
}
