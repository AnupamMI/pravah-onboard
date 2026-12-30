// The time slider is a per-browser preview: it never moves the shared clock, each browser's snapshot is computed for
// its own previewed date on the server, and writes are refused (409, with the note) until it goes back to today.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { blockedByPreview } from "@/lib/client/data";
import { PREVIEW_COOKIE, PREVIEW_NOTE, validPreviewDate } from "@/lib/preview";
import { ActionError } from "@/lib/server/actions";
import { assertNotPreviewing, clockToday, previewFromCookieHeader } from "@/lib/server/preview";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import { progress } from "@/lib/rules";

let mem: ReturnType<typeof freshMemory>;
let store: Store;
beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  mem = freshMemory(); // one store for the file: the routes keep the first one they see
  (globalThis as { __pravahMem?: unknown }).__pravahMem = mem; // the routes read this same store
  store = memoryStore(mem);
});
const cookie = (d: string) => `theme=dark; ${PREVIEW_COOKIE}=${d}; other=1`;
const req = (url: string, init: RequestInit & { cookie?: string } = {}) => new Request(`http://x${url}`, { ...init, headers: { "content-type": "application/json", ...(init.cookie ? { cookie: init.cookie } : {}) } });

describe("preview cookie", () => {
  it("only a real YYYY-MM-DD date is a preview", () => {
    expect(previewFromCookieHeader(cookie("2026-12-01"))).toBe("2026-12-01");
    expect(previewFromCookieHeader("a=1")).toBeNull();
    expect(previewFromCookieHeader(null)).toBeNull();
    for (const bad of ["2026-13-01", "2026-02-30", "x", "1999-01-01", "2026-12-01'--"]) expect(validPreviewDate(bad)).toBeNull();
  });
});

describe("snapshot for a previewed date", () => {
  it("is computed for that date; the shared clock doesn't move", async () => {
    const now = await loadSnapshot(store);
    const early = await loadSnapshot(store, { today: "2026-12-01" });
    expect(now.today).toBe(DEMO_TODAY);
    expect(now.preview).toBeNull();
    expect(early.today).toBe("2026-12-01");
    expect(early.preview).toEqual({ clock: DEMO_TODAY });
    expect(await clockToday(store)).toBe(DEMO_TODAY);
    // Work completed after 1 Dec hasn't happened yet in the preview.
    const sneha = (s: typeof now) => progress(s.tasks.filter((t) => t.employee_id === "emp_sneha"));
    expect(sneha(early)).toBeLessThan(sneha(now));
    // Previewing the demo date itself is no preview.
    expect((await loadSnapshot(store, { today: DEMO_TODAY })).preview).toBeNull();
  });

  it("GET /api/state follows this browser's cookie only", async () => {
    const { GET } = await import("@/app/api/state/route");
    const mine = await (await GET(req("/api/state?as=emp_meera", { cookie: cookie("2026-12-01") }))).json();
    const theirs = await (await GET(req("/api/state?as=emp_meera"))).json();
    expect(mine.today).toBe("2026-12-01");
    expect(mine.preview).toEqual({ clock: DEMO_TODAY });
    expect(theirs.today).toBe(DEMO_TODAY);
    expect(theirs.preview).toBeNull();
  });
});

describe("POST /api/clock sets the preview, never the clock", () => {
  it("sets the cookie for another date and clears it on reset", async () => {
    const { POST } = await import("@/app/api/clock/route");
    const set = await POST(req("/api/clock", { method: "POST", body: JSON.stringify({ actorId: "emp_meera", today: "2027-01-20" }) }));
    expect(set.status).toBe(200);
    expect(set.headers.get("set-cookie")).toMatch(new RegExp(`${PREVIEW_COOKIE}=2027-01-20;.*Path=/`, "i"));
    expect(set.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect((await set.json()).result).toEqual({ today: "2027-01-20", preview: { clock: DEMO_TODAY } });
    expect(await clockToday(store)).toBe(DEMO_TODAY);
    expect(mem.app_clock).toEqual([expect.objectContaining({ today: DEMO_TODAY })]);

    const reset = await POST(req("/api/clock", { method: "POST", body: JSON.stringify({ actorId: "emp_meera", today: "reset" }) }));
    expect(reset.headers.get("set-cookie")).toMatch(new RegExp(`${PREVIEW_COOKIE}=;.*Max-Age=0`, "i"));
    expect((await reset.json()).result.preview).toBeNull();
  });

  it("TIME_SLIDER_MODE=shared (a local or presenter run) moves the shared clock, as before", async () => {
    vi.stubEnv("TIME_SLIDER_MODE", "shared");
    try {
      const { POST } = await import("@/app/api/clock/route");
      const moved = await POST(req("/api/clock", { method: "POST", body: JSON.stringify({ actorId: "emp_meera", today: "2027-01-20" }) }));
      expect(moved.status).toBe(200);
      expect(moved.headers.get("set-cookie")).toBeNull();
      expect(await clockToday(store)).toBe("2027-01-20");
      await POST(req("/api/clock", { method: "POST", body: JSON.stringify({ actorId: "emp_meera", today: "reset" }) }));
      expect(await clockToday(store)).toBe(DEMO_TODAY);
    } finally {
      vi.stubEnv("TIME_SLIDER_MODE", "");
    }
  });

  it("rejects a date outside the demo", async () => {
    const { POST } = await import("@/app/api/clock/route");
    expect((await POST(req("/api/clock", { method: "POST", body: JSON.stringify({ actorId: "emp_meera", today: "1990-01-01" }) }))).status).toBe(400);
  });
});

describe("writes while previewing", () => {
  it("are refused on the server with the note; reads still work", async () => {
    await expect(assertNotPreviewing(req("/x", { cookie: cookie("2026-12-01") }), store)).rejects.toThrow(PREVIEW_NOTE);
    await expect(assertNotPreviewing(req("/x", { cookie: cookie("2026-12-01") }), store)).rejects.toBeInstanceOf(ActionError);
    await expect(assertNotPreviewing(req("/x", { cookie: cookie(DEMO_TODAY) }), store)).resolves.toBeUndefined();
    await expect(assertNotPreviewing(req("/x"), store)).resolves.toBeUndefined();

    const { POST } = await import("@/app/api/tasks/route");
    const task = (mem.tasks as { id: string; employee_id: string; status: string; owner_role: string }[]).find((t) => t.employee_id === "emp_aarav" && t.status === "not_started" && t.owner_role === "joiner")!;
    const body = JSON.stringify({ actorId: "emp_aarav", taskId: task.id, status: "in_progress" });
    const refused = await POST(req("/api/tasks", { method: "POST", body, cookie: cookie("2026-12-01") }));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(PREVIEW_NOTE);
    expect((mem.tasks as { id: string; status: string }[]).find((t) => t.id === task.id)!.status).toBe("not_started");
    const ok = await POST(req("/api/tasks", { method: "POST", body }));
    expect(ok.status).toBe(200);
  });

  it("the browser blocks writes but not reads, the assistant or going back to today", () => {
    const preview = { preview: { clock: DEMO_TODAY } };
    expect(blockedByPreview(preview, "/api/tasks")).toBe(true);
    expect(blockedByPreview(preview, "/api/nudges/n1")).toBe(true);
    expect(blockedByPreview(preview, "/api/circle", true)).toBe(false);
    expect(blockedByPreview(preview, "/api/clock")).toBe(false);
    expect(blockedByPreview(preview, "/api/assistant")).toBe(false);
    expect(blockedByPreview({ preview: null }, "/api/tasks")).toBe(false);
  });
});
