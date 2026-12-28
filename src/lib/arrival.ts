// Arrival & relocation support (pure, tested in arrival.test.ts).
//
// A. Relocation kit (pre-joining): the joiner says where they live now and whether they'll relocate. Joining from
//    outside Delhi NCR, or relocating → a kit: a CURATED guide to areas near the Gurugram office (commute, typical
//    rent ranges, nearest metro), Google Maps links (no API key), a side-by-side compare and Day-1 directions.
//    Labelled "guide — verify before booking". With GOOGLE_MAPS_API_KEY set on the server, commute times come live
//    from Google Maps (server/maps.ts); without it the UI says the guide is curated.
// B. Arrival support (Weeks 1–4): SIMULATED daily check-in times (in real life: the HRMS, e.g. Keka) — no GPS, no
//    location tracking. Rule: late on ≥3 of the last 5 workdays in the first 4 weeks AND (relocated recently OR a long
//    commute) → Follow-up drafts a SUPPORTIVE buddy check-in for approval. Never a warning, a penalty or a ranking.
//    The manager sees "Arrival help suggested" (no times); HR sees department patterns only, from 3 joiners up.
import { addDays, diffDays } from "./dates";
import type { Employee } from "./types";

export const ARRIVAL = {
  /** Office core hours start; a check-in after LATE_AFTER counts as late (a 15-minute grace). */
  OFFICE_START: "09:30",
  LATE_AFTER: "09:45",
  WINDOW_WORKDAYS: 5,
  LATE_MIN: 3,
  /** Journey days 1..28 (weeks 1–4). */
  FIRST_DAYS: 28,
  LONG_COMMUTE_MIN: 60,
  /** HR's department pattern needs at least this many joiners in weeks 1–4 with check-ins. */
  MIN_GROUP: 3,
  CITY_MAX: 60,
} as const;

// ------------------------------------------------------------------ the curated guide (Gurugram office)
/** The demo office (the company is fictional; the location is a real business district, for real directions). */
export const OFFICE = {
  label: "Office — DLF Cyber City, Gurugram",
  mapsQuery: "DLF Cyber City, Gurugram, Haryana",
  metro: "Cyber City (Rapid Metro), 3 min walk",
} as const;

export type TravelMode = "transit" | "driving" | "walking";
type Range = [number, number];

export interface Area {
  id: string;
  name: string;
  /** Google Maps search text for the area. */
  mapsQuery: string;
  nearestMetro: string;
  /** Road distance to the office, km (approximate). */
  distanceKm: number;
  /** Typical weekday-morning minutes to the office. Under SHORT_HOP_KM: walk + auto, never metro (a station change
   *  takes longer than the trip). metro = null where the metro doesn't actually help. */
  commute: { walk: Range | null; auto: Range; metro: Range | null };
  /** How "Directions to office" opens: walking for very short hops, driving for short-to-medium, transit where metro helps. */
  mode: TravelMode;
  /** Typical monthly rent ranges, ₹ (late 2026; verify before booking). */
  rent: { pg: Range; sharedFlat: Range };
  note: string;
}

/** Below this, a metro ride isn't worth it: show walk / auto. */
export const SHORT_HOP_KM = 3;

export const GUIDE_LABEL = "Guide — verify before booking";
export const GUIDE_SOURCE = "Relocation & stay guide (curated by HR, Dec 2026)";
export const GUIDE_NOTE =
  "Rent ranges are typical monthly asks for a PG bed (meals often included) or one room in a shared flat; commute times are typical weekday mornings. Both change — check listings, visit before you pay a deposit, and never pay a broker you haven't met.";

export const AREAS: Area[] = [
  {
    id: "dlf_phase_3",
    name: "DLF Phase 3 (U & V blocks)",
    mapsQuery: "DLF Phase 3, Gurugram",
    nearestMetro: "Moulsari Avenue (Rapid Metro)",
    distanceKm: 1.9,
    commute: { walk: [20, 25], auto: [7, 10], metro: null },
    mode: "walking",
    rent: { pg: [10000, 18000], sharedFlat: [12000, 20000] },
    note: "Walkable to Cyber City; busy, lots of PGs and food options.",
  },
  {
    id: "sikanderpur",
    name: "Sikanderpur",
    mapsQuery: "Sikanderpur, Gurugram",
    nearestMetro: "Sikanderpur (Yellow Line + Rapid Metro)",
    distanceKm: 2.6,
    commute: { walk: [30, 35], auto: [8, 12], metro: null },
    mode: "driving",
    rent: { pg: [9000, 16000], sharedFlat: [10000, 18000] },
    note: "Interchange station — easy for weekend trips into Delhi; to the office an auto is quicker than the metro.",
  },
  {
    id: "mg_road",
    name: "MG Road",
    mapsQuery: "MG Road, Gurugram",
    nearestMetro: "MG Road (Yellow Line)",
    distanceKm: 4.5,
    commute: { walk: null, auto: [15, 20], metro: [20, 25] },
    mode: "transit",
    rent: { pg: [10000, 18000], sharedFlat: [12000, 22000] },
    note: "Malls and restaurants nearby; by metro, change to the Rapid Metro at Sikanderpur.",
  },
  {
    id: "sushant_lok_1",
    name: "Sushant Lok 1",
    mapsQuery: "Sushant Lok 1, Gurugram",
    nearestMetro: "IFFCO Chowk (Yellow Line)",
    distanceKm: 4,
    commute: { walk: null, auto: [12, 18], metro: null },
    mode: "driving",
    rent: { pg: [9000, 15000], sharedFlat: [10000, 18000] },
    note: "Quieter residential blocks; an auto or cab is quicker than the metro (it needs a change at Sikanderpur).",
  },
  {
    id: "sector_56",
    name: "Sector 56 (Golf Course Road)",
    mapsQuery: "Sector 56, Gurugram",
    nearestMetro: "Sector 55–56 (Rapid Metro)",
    distanceKm: 8,
    commute: { walk: null, auto: [20, 30], metro: [25, 30] },
    mode: "transit",
    rent: { pg: [10000, 17000], sharedFlat: [12000, 20000] },
    note: "Rapid Metro runs straight to Cyber City — no change, steady in traffic; greener, more spread out.",
  },
  {
    id: "sohna_road",
    name: "Sohna Road (Sectors 48–49)",
    mapsQuery: "Sohna Road, Sector 49, Gurugram",
    nearestMetro: "No metro nearby — Sector 55–56 by cab",
    distanceKm: 10,
    commute: { walk: null, auto: [30, 40], metro: null },
    mode: "driving",
    rent: { pg: [8000, 14000], sharedFlat: [9000, 16000] },
    note: "Lower rents, but plan on a cab or office shuttle; traffic varies a lot.",
  },
];

export const areaById = (id: string) => AREAS.find((a) => a.id === id) ?? null;
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const rentText = ([a, b]: [number, number]) => `${rupees(a)}–${rupees(b)}`;
export const minText = ([a, b]: Range) => `${a}–${b} min`;
const kmText = (km: number) => `~${km} km`;
/** e.g. "~1.9 km · walk 20–25 min · auto/cab 7–10 min" or "~8 km · metro 25–30 min · auto/cab 20–30 min". */
export function commuteText(a: Pick<Area, "commute" | "distanceKm">): string {
  const parts = [kmText(a.distanceKm)];
  if (a.commute.walk) parts.push(`walk ${minText(a.commute.walk)}`);
  if (a.commute.metro) parts.push(`metro ${minText(a.commute.metro)}`);
  parts.push(`auto/cab ${minText(a.commute.auto)}`);
  return parts.join(" · ");
}
const metroCell = (a: Area) => (a.commute.metro ? minText(a.commute.metro) : a.distanceKm < SHORT_HOP_KM ? "Not needed — walk or auto" : "No direct metro");

// ------------------------------------------------------------------ Google Maps links (Maps URLs — no API key)
const MAPS = "https://www.google.com/maps";
export function mapsDirections(origin: string, destination: string, mode: TravelMode = "transit"): string {
  const q = new URLSearchParams({ api: "1", origin, destination, travelmode: mode });
  return `${MAPS}/dir/?${q.toString()}`;
}
export function mapsSearch(query: string): string {
  return `${MAPS}/search/?${new URLSearchParams({ api: "1", query }).toString()}`;
}
/** Day-1 directions to the office: from an area (or "your location" when none is chosen — Maps asks). */
export const dayOneDirections = (area: Area | null, mode: TravelMode = "transit") =>
  area ? mapsDirections(area.mapsQuery, OFFICE.mapsQuery, mode) : `${MAPS}/dir/?${new URLSearchParams({ api: "1", destination: OFFICE.mapsQuery, travelmode: mode }).toString()}`;

/** Side-by-side rows for 2–3 chosen areas (unknown ids dropped, at most 3). */
export function compareAreas(ids: string[]) {
  const picked = [...new Set(ids)].map(areaById).filter((a): a is Area => !!a).slice(0, 3);
  return {
    areas: picked,
    rows: [
      { label: "Distance", values: picked.map((a) => kmText(a.distanceKm)) },
      { label: "Walk", values: picked.map((a) => (a.commute.walk ? minText(a.commute.walk) : "Too far")) },
      { label: "Auto / cab", values: picked.map((a) => minText(a.commute.auto)) },
      { label: "Metro to office", values: picked.map(metroCell) },
      { label: "Nearest metro", values: picked.map((a) => a.nearestMetro) },
      { label: "PG (per month)", values: picked.map((a) => rentText(a.rent.pg)) },
      { label: "Shared flat, 1 room", values: picked.map((a) => rentText(a.rent.sharedFlat)) },
    ],
  };
}

/** The guide as a document (so Ask Pravah can answer "where should I stay?" and cite it). */
export function guideMarkdown(): string {
  return [
    `# Relocation & stay guide — Gurugram office`,
    ``,
    `**${GUIDE_LABEL}.** ${GUIDE_NOTE}`,
    ``,
    `- **Office:** DLF Cyber City, Gurugram. Nearest metro: ${OFFICE.metro}.`,
    ...AREAS.map((a) => `- **${a.name}:** ${commuteText(a)}; nearest metro ${a.nearestMetro}; PG ${rentText(a.rent.pg)}/month, shared flat room ${rentText(a.rent.sharedFlat)}/month. ${a.note}`),
    `- **Where to stay near the office:** DLF Phase 3 and Sikanderpur are closest (under 3 km — a 20–35 minute walk or a 7–12 minute auto ride); Sector 56 has a direct Rapid Metro, and MG Road is a metro ride with one change; Sushant Lok 1 and Sohna Road are best by auto or cab, and Sohna Road has the lowest rents. Stay in a PG or a shared flat near a metro station for your first weeks.`,
    `- **Day 1:** arrive by 09:30; take the Rapid Metro to Cyber City, or a cab to DLF Cyber City. Your buddy can meet you at reception.`,
    `- **Questions:** your buddy or your People Partner, Meera Joshi.`,
  ].join("\n");
}

// ------------------------------------------------------------------ the pre-joining answers
export interface RelocationAnswer {
  /** = employee_id (one answer per person). */
  id: string;
  employee_id: string;
  current_city: string;
  relocating: boolean;
  /** Rough minutes from where they'll live to the office (optional). */
  commute_minutes: number | null;
  answered_at: string;
}
/** Delhi NCR — joining from here is "local" (no kit unless relocating). */
const NCR = ["gurugram", "gurgaon", "delhi", "new delhi", "noida", "greater noida", "ghaziabad", "faridabad", "manesar", "dwarka"];
export const isNcr = (city: string) => NCR.includes(city.trim().toLowerCase().replace(/\s+/g, " "));
/** The kit appears when they're relocating, or joining from outside Delhi NCR. */
export const needsKit = (a: Pick<RelocationAnswer, "current_city" | "relocating"> | null | undefined) => !!a && (a.relocating || !isNcr(a.current_city));
export function relocationProblem(input: { current_city: string; relocating: boolean; commute_minutes?: number | null }): string | null {
  const city = input.current_city.trim();
  if (city.length < 2 || city.length > ARRIVAL.CITY_MAX) return "Enter the city you live in now";
  if (/[<>{}@]|https?:/i.test(city)) return "Just the city name, please";
  const m = input.commute_minutes;
  if (m !== null && m !== undefined && !(Number.isInteger(m) && m >= 0 && m <= 240)) return "Commute: minutes between 0 and 240";
  return null;
}

// ------------------------------------------------------------------ arrival check-ins (SIMULATED)
export interface ArrivalCheckin {
  id: string; // '<employee>@<day>'
  employee_id: string;
  day: string; // YYYY-MM-DD
  check_in: string; // HH:MM, local time
  source: "simulated_hrms";
}
export const ARRIVAL_SOURCE_LABEL = "SIMULATED check-in times — in real life these come from the HRMS (e.g. Keka). No GPS, no location tracking.";
export const isWorkday = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
export const isLate = (time: string) => time > ARRIVAL.LATE_AFTER;

export interface ArrivalSignal {
  /** Late check-ins among the last WINDOW_WORKDAYS workdays (counts only; times never leave the server). */
  late: number;
  of: number;
  relocated: boolean;
  longCommute: boolean;
  inFirstWeeks: boolean;
  fires: boolean;
}

/** The rule: ≥3 late of the last 5 workdays, in weeks 1–4, AND (relocated recently OR long commute). */
export function arrivalSignal(joiner: Pick<Employee, "id" | "joining_date">, checkins: ArrivalCheckin[], answer: RelocationAnswer | null, today: string): ArrivalSignal {
  const day = joiner.joining_date ? diffDays(joiner.joining_date, today) : -1;
  const inFirstWeeks = day >= 1 && day <= ARRIVAL.FIRST_DAYS;
  const start = joiner.joining_date ?? today;
  const last = checkins
    .filter((c) => c.employee_id === joiner.id && c.day >= start && c.day <= today && c.day <= addDays(start, ARRIVAL.FIRST_DAYS) && isWorkday(c.day))
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, ARRIVAL.WINDOW_WORKDAYS);
  const late = last.filter((c) => isLate(c.check_in)).length;
  const relocated = !!answer?.relocating;
  const longCommute = (answer?.commute_minutes ?? 0) >= ARRIVAL.LONG_COMMUTE_MIN;
  return { late, of: last.length, relocated, longCommute, inFirstWeeks, fires: inFirstWeeks && last.length >= ARRIVAL.LATE_MIN && late >= ARRIVAL.LATE_MIN && (relocated || longCommute) };
}

/** HR's view: per department, how many joiners in weeks 1–4 got an arrival-help suggestion — only from MIN_GROUP up. */
export function arrivalPatterns(joiners: Employee[], signals: Record<string, ArrivalSignal>) {
  const depts = [...new Set(joiners.map((j) => j.department))].sort();
  return depts.map((department) => {
    const group = joiners.filter((j) => j.department === department && signals[j.id]?.inFirstWeeks && signals[j.id].of > 0);
    const shown = group.length >= ARRIVAL.MIN_GROUP;
    return { department, joiners: group.length, shown, suggested: shown ? group.filter((j) => signals[j.id].fires).length : null };
  });
}
export const NOT_ENOUGH_ARRIVAL = `Not enough to show (fewer than ${ARRIVAL.MIN_GROUP} joiners in weeks 1–4)`;
