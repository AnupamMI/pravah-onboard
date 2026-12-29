// Date helpers on plain YYYY-MM-DD strings, computed in UTC so results never depend on the server's timezone.

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(date: string, days: number): string {
  return new Date(toUtc(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function diffDays(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/** The joiner's journey day: Day 0 = joining date, negative before joining. */
export function journeyDay(joiningDate: string, today: string): number {
  return diffDays(joiningDate, today);
}

export function formatDate(date: string): string {
  return new Date(toUtc(date)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** "24 September 2026" — for letters, where the year matters. */
export function formatLongDate(date: string): string {
  return new Date(toUtc(date)).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
