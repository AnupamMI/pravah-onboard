// Anonymous questions: 3 a day per browser, counted in localStorage (no identifier leaves the browser).
// Pure functions over a Storage-like object so they can be tested; every access is wrapped (private mode, quotas).
import { AI_LIMITS } from "@/lib/aiUsage";

export const ANON_LIMIT_KEY = "pravah.anon.daily.v1";
type KV = Pick<Storage, "getItem" | "setItem">;

export const localDay = (now: Date = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export function usedToday(storage: KV | null, day: string = localDay()): number {
  try {
    const raw = storage?.getItem(ANON_LIMIT_KEY);
    if (!raw) return 0;
    const v = JSON.parse(raw) as { day?: string; n?: number };
    return v.day === day ? Number(v.n ?? 0) : 0;
  } catch {
    return 0;
  }
}

export function countOne(storage: KV | null, day: string = localDay()): number {
  const n = usedToday(storage, day) + 1;
  try {
    storage?.setItem(ANON_LIMIT_KEY, JSON.stringify({ day, n }));
  } catch {
    /* storage unavailable: the server throttle still applies */
  }
  return n;
}

export const remainingToday = (storage: KV | null, limit: number = AI_LIMITS.ANON_PER_BROWSER, day: string = localDay()) => Math.max(0, limit - usedToday(storage, day));

export function browserStorage(): KV | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
