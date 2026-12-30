// The verified Supabase Auth session (real login, DEMO_MODE=false). Cookies hold the session (set by @supabase/ssr in
// the proxy and the OAuth callback); auth.getUser() verifies it with Supabase Auth on every call — the server never
// trusts a user id from the browser. Never logs tokens.
import "server-only";
import type { NextRequest, NextResponse } from "next/server";

export interface SessionUser {
  id: string;
  email: string | null;
  /** Supabase confirmed this address (OAuth providers and magic links do). Only then may it link an employee. */
  emailVerified: boolean;
}

type CookieRow = { name: string; value: string };
type CookieSet = { name: string; value: string; options?: Record<string, unknown> };

/** Cookies of a request (route handler, proxy) or of the current request (next/headers). */
async function cookieRows(req?: Request): Promise<CookieRow[]> {
  if (req) {
    const header = req.headers.get("cookie") ?? "";
    return header
      .split(";")
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const i = c.indexOf("=");
        return { name: c.slice(0, i), value: decodeURIComponent(c.slice(i + 1)) };
      });
  }
  const { cookies } = await import("next/headers");
  return (await cookies()).getAll();
}

/** A Supabase client bound to the request's auth cookies; `onSet` receives refreshed cookies (proxy, callback). */
export async function authClient(req?: Request, onSet?: (rows: CookieSet[]) => void) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const rows = await cookieRows(req);
  const { createServerClient } = await import("@supabase/ssr");
  return createServerClient(url, key, {
    cookies: {
      getAll: () => rows,
      setAll: (set: CookieSet[]) => onSet?.(set),
    },
  });
}

/** The signed-in user, verified with Supabase Auth, or null. */
export async function sessionUser(req?: Request): Promise<SessionUser | null> {
  try {
    const client = await authClient(req);
    if (!client) return null;
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    const u = data.user;
    return { id: u.id, email: u.email ?? null, emailVerified: !!u.email_confirmed_at };
  } catch {
    return null;
  }
}

/** Proxy: verify (and refresh) the session, copying refreshed cookies onto `res`. */
export async function refreshSession(req: NextRequest, res: NextResponse): Promise<SessionUser | null> {
  try {
    const client = await authClient(req, (set) => {
      for (const c of set) res.cookies.set(c.name, c.value, c.options as Parameters<typeof res.cookies.set>[2]);
    });
    if (!client) return null;
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? null, emailVerified: !!data.user.email_confirmed_at };
  } catch {
    return null;
  }
}
