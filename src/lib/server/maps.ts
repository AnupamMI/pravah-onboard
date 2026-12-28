// Optional live Google Maps data for the relocation kit. GOOGLE_MAPS_API_KEY is server only (Vercel env /
// .env.local) — never sent to a browser, never logged, never in an error shown to anyone (the key is masked out).
// Without the key (or if a call fails) the kit uses the curated guide and says so.
//
//   Distance Matrix API: typical weekday-morning commute from each guide area to the office (transit + driving).
//   Places API (New) Text Search: the nearest metro station to each area.
//
// Google's terms: results are shown with "Google Maps" attribution, only next to Google Maps links, and are not
// stored — only kept in this process's memory for up to an hour (no database rows, no export).
import "server-only";
import { AREAS, OFFICE, type Area } from "@/lib/arrival";

export interface LiveArea {
  id: string;
  metroMin: number | null;
  cabMin: number | null;
  nearestMetro: string | null;
}
export type GuideSource =
  | { mode: "curated"; note: string }
  | { mode: "live"; note: string; attribution: "Google Maps"; areas: LiveArea[]; fetched_at: string };

export const CURATED_NOTE = "Curated guide — live Google Maps data is off on this server (no GOOGLE_MAPS_API_KEY), so commute times and stations are HR's typical figures.";
const TTL_MS = 60 * 60 * 1000;
let cache: { at: number; value: GuideSource } | null = null;
export const clearMapsCacheForTests = () => (cache = null);

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const mask = (s: string, key: string) => (key ? s.split(key).join("[key]") : s).replace(/key=[^&\s]+/g, "key=[key]").slice(0, 160);

/** Next weekday 09:00 IST, as a Unix time (for a typical morning commute). */
export function nextMorning(now = new Date()): number {
  const d = new Date(now.getTime());
  for (let i = 1; i <= 7; i++) {
    const c = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + i, 3, 30)); // 09:00 IST = 03:30 UTC
    if (c.getUTCDay() !== 0 && c.getUTCDay() !== 6) return Math.floor(c.getTime() / 1000);
  }
  return Math.floor(now.getTime() / 1000) + 86400;
}

async function matrix(f: Fetch, key: string, mode: "transit" | "driving", areas: Area[], when: number): Promise<(number | null)[]> {
  const q = new URLSearchParams({ origins: areas.map((a) => a.mapsQuery).join("|"), destinations: OFFICE.mapsQuery, mode, departure_time: String(when), key });
  const r = await f(`https://maps.googleapis.com/maps/api/distancematrix/json?${q}`);
  if (!r.ok) throw new Error(`Distance Matrix ${r.status}`);
  const j = (await r.json()) as { status: string; error_message?: string; rows?: { elements: { status: string; duration?: { value: number }; duration_in_traffic?: { value: number } }[] }[] };
  if (j.status !== "OK") throw new Error(`Distance Matrix ${j.status}${j.error_message ? `: ${j.error_message}` : ""}`);
  return (j.rows ?? []).map((row) => {
    const e = row.elements[0];
    const s = e?.status === "OK" ? (e.duration_in_traffic?.value ?? e.duration?.value ?? null) : null;
    return s === null ? null : Math.round(s / 60);
  });
}

async function nearestMetro(f: Fetch, key: string, area: Area): Promise<string | null> {
  const r = await f("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.displayName" },
    body: JSON.stringify({ textQuery: `metro station near ${area.mapsQuery}`, includedType: "subway_station", maxResultCount: 1 }),
  });
  if (!r.ok) throw new Error(`Places ${r.status}`);
  const j = (await r.json()) as { places?: { displayName?: { text?: string } }[] };
  return j.places?.[0]?.displayName?.text ?? null;
}

/** The kit's data source: live (key set and calls OK) or the curated guide, with an honest note either way. */
export async function guideSource(opts: { fetch?: Fetch; now?: Date } = {}): Promise<GuideSource> {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim() ?? "";
  if (!key) return { mode: "curated", note: CURATED_NOTE };
  const now = opts.now ?? new Date();
  if (cache && now.getTime() - cache.at < TTL_MS) return cache.value;
  const f = opts.fetch ?? fetch;
  try {
    const when = nextMorning(now);
    const [metro, cab, stations] = await Promise.all([matrix(f, key, "transit", AREAS, when), matrix(f, key, "driving", AREAS, when), Promise.all(AREAS.map((a) => nearestMetro(f, key, a).catch(() => null)))]);
    const value: GuideSource = {
      mode: "live",
      note: "Commute times and nearest stations from Google Maps (typical next-weekday 9 am); rents are still HR's guide.",
      attribution: "Google Maps",
      areas: AREAS.map((a, i) => ({ id: a.id, metroMin: metro[i] ?? null, cabMin: cab[i] ?? null, nearestMetro: stations[i] })),
      fetched_at: now.toISOString(),
    };
    cache = { at: now.getTime(), value };
    return value;
  } catch (e) {
    console.error("maps:", mask((e as Error).message, key));
    return { mode: "curated", note: `Curated guide — live Google Maps data is unavailable right now (${mask((e as Error).message, key)}).` };
  }
}
