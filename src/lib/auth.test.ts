// Real login (DEMO_MODE=false): the server takes the person ONLY from the verified session — ?as= and actorId are
// ignored — maps a session to an employee by auth_user_id or (first login) a verified email, and gates pages and APIs.
// The Supabase session is mocked; no network, no live database. DEMO_MODE unset keeps the demo exactly as before.
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/server/auth/session";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Snapshot } from "@/lib/types";

const session = vi.hoisted(() => ({ user: null as SessionUser | null, signedOut: 0, exchanged: [] as string[] }));
vi.mock("@/lib/server/auth/session", () => ({
  sessionUser: async () => session.user,
  refreshSession: async () => session.user,
  authClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: session.user }, error: null }),
      exchangeCodeForSession: async (code: string) => {
        session.exchanged.push(code);
        const u = session.user;
        return u ? { data: { user: { id: u.id, email: u.email, email_confirmed_at: u.emailVerified ? "2026-12-30T00:00:00Z" : null } }, error: null } : { data: { user: null }, error: new Error("bad code") };
      },
      signOut: async () => {
        session.signedOut++;
        return { error: null };
      },
    },
  }),
}));

import { isDemoMode } from "@/lib/authMode";
import { employeeForUser, resolveActorId } from "@/lib/server/auth/identity";

let mem: ReturnType<typeof freshMemory>;
let store: Store;
const SNEHA_UID = "11111111-1111-4111-8111-111111111111";
const MEERA_UID = "55555555-5555-4555-8555-555555555555";
const signIn = (id: string, email: string | null, emailVerified = true) => (session.user = { id, email, emailVerified });
const emailOf = async (id: string) => (await store.get<Employee>("employees", id))!.email;

beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  mem = freshMemory();
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem;
  store = memoryStore(mem);
});
beforeEach(() => {
  session.user = null;
  vi.stubEnv("DEMO_MODE", "false");
});
afterEach(() => vi.stubEnv("DEMO_MODE", ""));

const ADD = { name: "Test Person", department: "Engineering", designation: "Engineer", managerId: "emp_ananya", buddyId: null, joiningDate: "2026-12-28", source: "ui" };
const get = (url: string) => new Request(`http://x${url}`);
const post = (url: string, body: unknown) => new Request(`http://x${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("DEMO_MODE switch", () => {
  it("defaults to demo; only DEMO_MODE=false turns real login on", () => {
    expect(isDemoMode({})).toBe(true);
    expect(isDemoMode({ DEMO_MODE: "true" })).toBe(true);
    expect(isDemoMode({ DEMO_MODE: "FALSE " })).toBe(false);
    expect(isDemoMode({ DEMO_MODE: "no" })).toBe(true);
  });
});

describe("session → employee", () => {
  it("links on first login by verified email, then by auth_user_id (even if the email later changes)", async () => {
    const sneha = await emailOf("emp_sneha");
    const me = await employeeForUser({ id: SNEHA_UID, email: sneha.toUpperCase(), emailVerified: true }, store);
    expect(me?.id).toBe("emp_sneha");
    expect((await store.get<Employee>("employees", "emp_sneha"))?.auth_user_id).toBe(SNEHA_UID);
    expect((await employeeForUser({ id: SNEHA_UID, email: "changed@elsewhere.test", emailVerified: true }, store))?.id).toBe("emp_sneha");
  });
  it("never links an unverified email, an unknown email, or an employee already linked to someone else", async () => {
    expect(await employeeForUser({ id: "u-unverified", email: await emailOf("emp_rohan"), emailVerified: false }, store)).toBeNull();
    expect(await employeeForUser({ id: "u-unknown", email: "nobody@example.test", emailVerified: true }, store)).toBeNull();
    expect(await employeeForUser({ id: "u-imposter", email: await emailOf("emp_sneha"), emailVerified: true }, store)).toBeNull();
  });
  it("role and team come from the employee record, never from the client", async () => {
    const me = await employeeForUser({ id: SNEHA_UID, email: null, emailVerified: true }, store);
    expect(me?.role).toBe("joiner");
    expect(me?.manager_id).toBe("emp_ananya");
  });
});

describe("?as= and actorId are ignored with real login", () => {
  it("/api/state: no session → 401; with a session → that person's view, whatever ?as= says", async () => {
    const { GET } = await import("@/app/api/state/route");
    expect((await GET(get("/api/state?as=emp_meera"))).status).toBe(401);
    signIn(SNEHA_UID, null);
    const snap = (await (await GET(get("/api/state?as=emp_meera"))).json()) as Snapshot;
    expect(snap.auth).toBe("session");
    expect(snap.viewer).toBe("emp_sneha");
    // Scoped to Sneha, not HR: no other joiner's tasks, and nobody's auth id leaves the server.
    expect(new Set(snap.tasks.map((t) => t.employee_id))).toEqual(new Set(["emp_sneha"]));
    expect(snap.employees.some((e) => "auth_user_id" in e)).toBe(false);
  });
  it("a write claiming to be HR acts as the signed-in joiner (and is refused as such)", async () => {
    const { POST } = await import("@/app/api/joiners/route");
    signIn(SNEHA_UID, null);
    const before = (await store.all("employees")).length;
    const res = await POST(post("/api/joiners", { ...ADD, actorId: "emp_meera" }));
    expect(res.status).toBe(403);
    expect((await store.all("employees")).length).toBe(before);
  });
  it("the Autopilot switch: a joiner claiming to be HR is refused; the HR session switches it", async () => {
    const { POST } = await import("@/app/api/autopilot/route");
    const on = async () => ((await store.all<{ autopilot: boolean }>("app_settings"))[0]?.autopilot ?? false);
    expect((await POST(post("/api/autopilot", { actorId: "emp_meera", on: true }))).status).toBe(401);
    signIn(SNEHA_UID, null);
    expect((await POST(post("/api/autopilot", { actorId: "emp_meera", on: true }))).status).toBe(403);
    expect(await on()).toBe(false);
    await employeeForUser({ id: MEERA_UID, email: await emailOf("emp_meera"), emailVerified: true }, store);
    signIn(MEERA_UID, null);
    expect((await POST(post("/api/autopilot", { actorId: "emp_sneha", on: true }))).status).toBe(200);
    expect(await on()).toBe(true);
  });
  it("a write without a session → 401", async () => {
    const { POST } = await import("@/app/api/joiners/route");
    const res = await POST(post("/api/joiners", { ...ADD, actorId: "emp_meera" }));
    expect(res.status).toBe(401);
  });
  it("GET routes use the session's person: ?actorId=emp_meera from a joiner gets no HR-only data", async () => {
    const { GET } = await import("@/app/api/ai-audit/route");
    signIn(SNEHA_UID, null);
    expect((await GET(get("/api/ai-audit?actorId=emp_meera"))).status).toBe(403);
  });
  it("resolveActorId: session wins over the claim; demo mode keeps the claim", async () => {
    signIn(SNEHA_UID, null);
    expect(await resolveActorId(undefined, "emp_meera", store)).toBe("emp_sneha");
    vi.stubEnv("DEMO_MODE", "true");
    expect(await resolveActorId(undefined, "emp_meera", store)).toBe("emp_meera");
  });
});

describe("demo mode (default) is unchanged", () => {
  it("/api/state follows ?as= and says it's the demo", async () => {
    vi.stubEnv("DEMO_MODE", "");
    const { GET } = await import("@/app/api/state/route");
    const snap = (await (await GET(get("/api/state?as=emp_meera"))).json()) as Snapshot;
    expect(snap.auth).toBe("demo");
    expect(snap.viewer).toBeNull();
    expect(new Set(snap.tasks.map((t) => t.employee_id)).size).toBeGreaterThan(1);
  });
});

describe("proxy (server-side session gate)", () => {
  const run = async (path: string) => {
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(`http://x${path}`));
  };
  it("no session: pages redirect to /login (with next), APIs get 401, public pages pass", async () => {
    const page = await run("/joiner");
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe("http://x/login?next=%2Fjoiner");
    expect((await run("/api/state")).status).toBe(401);
    for (const open of ["/", "/login", "/auth/callback?code=x", "/verify?code=1", "/api/cron/demo-reset"]) expect((await run(open)).status, open).toBe(200);
  });
  it("HR-only pages check the session's role, not ?as=", async () => {
    signIn(SNEHA_UID, null);
    expect((await run("/hr/ai?as=emp_meera")).status).toBe(403);
    expect((await run("/joiner")).status).toBe(200);
    await employeeForUser({ id: MEERA_UID, email: await emailOf("emp_meera"), emailVerified: true }, store);
    signIn(MEERA_UID, null);
    expect((await run("/hr/ai")).status).toBe(200);
  });
  it("demo mode: no login needed; ?as= still gates the HR-only page", async () => {
    vi.stubEnv("DEMO_MODE", "");
    expect((await run("/joiner")).status).toBe(200);
    expect((await run("/hr/ai?as=emp_sneha")).status).toBe(403);
    expect((await run("/hr/ai?as=emp_meera")).status).toBe(200);
  });
});

describe("login flow (mocked Supabase session)", () => {
  it("callback: exchanges the code, links the employee, opens their dashboard", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    signIn("22222222-2222-4222-8222-222222222222", await emailOf("emp_ananya"));
    const res = await GET(get("/auth/callback?code=abc"));
    expect(session.exchanged).toContain("abc");
    expect(res.headers.get("location")).toBe("http://x/manager");
    expect((await store.get<Employee>("employees", "emp_ananya"))?.auth_user_id).toBe("22222222-2222-4222-8222-222222222222");
  });
  it("callback: keeps a safe local next, refuses an off-site one", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    signIn(SNEHA_UID, null);
    expect((await GET(get("/auth/callback?code=a&next=%2Fjoiner%3Ftab%3Dplan"))).headers.get("location")).toBe("http://x/joiner?tab=plan");
    expect((await GET(get("/auth/callback?code=a&next=%2F%2Fevil.test"))).headers.get("location")).toBe("http://x/joiner");
  });
  it("callback: no matching employee → signed out with a plain message; bad code → error", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    signIn("33333333-3333-4333-8333-333333333333", "stranger@example.test");
    const before = session.signedOut;
    expect((await GET(get("/auth/callback?code=b"))).headers.get("location")).toBe("http://x/login?error=no_employee");
    expect(session.signedOut).toBe(before + 1);
    session.user = null;
    expect((await GET(get("/auth/callback?code=bad"))).headers.get("location")).toBe("http://x/login?error=callback");
    expect((await GET(get("/auth/callback"))).headers.get("location")).toBe("http://x/login?error=callback");
  });
  it("sign out ends the session and goes to /login", async () => {
    const { POST } = await import("@/app/auth/signout/route");
    const before = session.signedOut;
    const res = await POST(new Request("http://x/auth/signout", { method: "POST" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://x/login");
    expect(session.signedOut).toBe(before + 1);
  });
});
