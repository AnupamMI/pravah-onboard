// Runs before every page and API request.
// DEMO_MODE (default): exactly as before — only the HR-only pages are gated: anyone else gets HTTP 403 and the
// "Not allowed — HR only" page (the URL stays the same). Identity is the demo's ?as= switcher; with no ?as= the HR
// page shows the default HR person.
// Real login (DEMO_MODE=false): the Supabase session is verified (and its cookies refreshed) here, on the server.
// Without a session, pages redirect to /login and APIs answer 401; the HR-only pages check the signed-in person's role
// from the employees record. Public: the landing page, /login, the OAuth callback, letter verification, the cron job
// and the HRMS new-hire webhook (secret-checked by its route).
import { NextResponse, type NextRequest } from "next/server";
import { isDemoMode } from "@/lib/authMode";
import { employeeForUser, SIGN_IN } from "@/lib/server/auth/identity";
import { refreshSession } from "@/lib/server/auth/session";
import { isHrPerson } from "@/lib/server/hrAccess";
import { getStore } from "@/lib/server/store";

export const config = { matcher: ["/((?!_next/|icon\\.svg|favicon\\.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml|woff2?)$).*)"] };

// The HRMS webhook is machine-to-machine: no session; its route accepts only the shared secret (x-hrms-secret).
const PUBLIC = [/^\/$/, /^\/login(\/|$)/, /^\/auth\//, /^\/verify(\/|$)/, /^\/api\/verify$/, /^\/api\/cron\//, /^\/api\/integrations\/hrms\/new-hire$/];
const HR_ONLY = /^\/hr\/ai(\/|$)/;

function notAllowed(req: NextRequest) {
  const to = new URL("/hr/ai/not-allowed", req.url);
  to.search = req.nextUrl.search;
  return NextResponse.rewrite(to, { status: 403 });
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const gated = HR_ONLY.test(path) && !path.startsWith("/hr/ai/not-allowed");
  if (isDemoMode()) {
    if (!gated) return NextResponse.next();
    const as = req.nextUrl.searchParams.get("as");
    if (as === null) return NextResponse.next();
    if (await isHrPerson(as, getStore)) return NextResponse.next();
    return notAllowed(req);
  }

  const res = NextResponse.next();
  const user = await refreshSession(req, res);
  if (PUBLIC.some((p) => p.test(path))) return res;
  if (!user) {
    if (path.startsWith("/api/")) return NextResponse.json({ error: SIGN_IN }, { status: 401 });
    const to = new URL("/login", req.url);
    to.searchParams.set("next", path);
    return NextResponse.redirect(to);
  }
  if (gated) {
    const me = await employeeForUser(user, getStore());
    if (me?.role !== "hr") return notAllowed(req);
  }
  return res;
}
