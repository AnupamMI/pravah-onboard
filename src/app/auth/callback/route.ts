// OAuth / magic-link callback (real login): exchanges the one-time code for a session (HTTP-only cookies, set here on
// the server), maps the verified user to an employee (auth_user_id, or the verified email on first login), and opens
// that person's dashboard. No employee for this user → signed out again, with a plain message.
import { NextResponse } from "next/server";
import { authClient } from "@/lib/server/auth/session";
import { employeeForUser } from "@/lib/server/auth/identity";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const dynamic = "force-dynamic";

const home = (e: Employee) => (e.role === "hr" ? "/hr" : e.role === "joiner" ? "/joiner" : "/manager");

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const to = (path: string) => new URL(path, url.origin);
  const pending: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const client = await authClient(req, (set) => pending.push(...set));
  if (!code || !client) return NextResponse.redirect(to("/login?error=callback"));
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  const user = data?.user;
  if (error || !user) return NextResponse.redirect(to("/login?error=callback"));
  const me = await employeeForUser({ id: user.id, email: user.email ?? null, emailVerified: !!user.email_confirmed_at }, getStore());
  if (!me) {
    await client.auth.signOut();
    const res = NextResponse.redirect(to("/login?error=no_employee"));
    for (const c of pending) res.cookies.set(c.name, c.value, c.options);
    return res;
  }
  const res = NextResponse.redirect(to(next && /^\/(?!\/)/.test(next) && next !== "/" ? next : home(me)));
  for (const c of pending) res.cookies.set(c.name, c.value, c.options);
  return res;
}
