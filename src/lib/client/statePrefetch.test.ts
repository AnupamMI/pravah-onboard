import { afterEach, describe, expect, it, vi } from "vitest";
import { prefetchScript, PREFETCH_MAX_AGE_MS, takePrefetched, takePrefetchedState } from "./statePrefetch";

const res = (text: string, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, text });

describe("data prefetch from the HTML", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a fresh prefetched response is used once, then the normal request takes over", async () => {
    vi.stubGlobal("window", { __pravahEarly: { "/api/state?as=emp_sneha": { at: 1000, res: res('{"a":1}') } } });
    expect(await takePrefetchedState("emp_ananya", 1500)).toBeNull(); // another person's data is never reused
    expect(await takePrefetchedState("emp_sneha", 1500)).toBe('{"a":1}');
    expect(await takePrefetchedState("emp_sneha", 1600)).toBeNull();
  });
  it("too old, failed, or missing → null (the caller fetches as before)", async () => {
    vi.stubGlobal("window", { __pravahEarly: { "/api/state?as=emp_meera": { at: 0, res: res("{}") }, "/x": { at: 0, res: res("no", false) } } });
    expect(await takePrefetchedState("emp_meera", PREFETCH_MAX_AGE_MS + 1)).toBeNull();
    expect(await takePrefetched("/x", 10)).toMatchObject({ ok: false });
    expect(await takePrefetched("/nothing", 10)).toBeNull();
  });
  it("the inline script starts /api/state for the viewer plus the page's extras, with the ?as= person filled in", () => {
    const s = prefetchScript(["/api/ai-audit?actorId={as}"]);
    expect(s).toContain('"/api/state?as={as}"');
    expect(s).toContain("'/joiner')===0?'emp_sneha'"); // no ?as= → the page's default person, as the dashboards use
    expect(s).toContain("/api/ai-audit?actorId={as}");
    expect(s).toMatch(/replace\('\{as\}',a\)/);
    expect(s).not.toMatch(/key|secret/i);
  });
});
