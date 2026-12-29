// Demo scale: ~200 SYNTHETIC joiners across 8 departments, for HR's "how does this look at scale?" view.
// Generated deterministically from a fixed seed (same input → same people, every time), with no AI calls, and kept
// apart from the brief data: nothing here is stored, nothing reads or changes the 5 brief joiners, and the agents and
// the AI Control Room never see it. The numbers still come from the real rules: each synthetic joiner gets the real
// journey template's tasks, and progress / health / overdue are computed by joinerSummary like everyone else's.
import { buildTemplates } from "@/data/plan";
import { addDays } from "./dates";
import { BAND_LABEL, type Band } from "./health";
import { generateTasks, matchTemplate } from "./journey";
import type { Employee, ExitRecord, Feedback, Phase, Snapshot, Task } from "./types";
import { joinerSummary, type JoinerSummary } from "./views";

import { SCALE } from "./scaleMeta";
export { SCALE };

/** Department, share of the joiners, and its managers (all fictional). */
export const SCALE_DEPARTMENTS: { name: string; weight: number; designation: string; managers: string[] }[] = [
  { name: "Technology", weight: 0.22, designation: "Software Engineer", managers: ["Aditi Rao", "Farhan Qureshi", "Lena D'Souza"] },
  { name: "Customer Success", weight: 0.16, designation: "Customer Success Associate", managers: ["Gautam Menon", "Ritika Bansal"] },
  { name: "Sales", weight: 0.15, designation: "Account Executive", managers: ["Harsh Vora", "Mitali Sen"] },
  { name: "Product", weight: 0.1, designation: "Associate Product Manager", managers: ["Nikhil Chawla", "Sara Fernandes"] },
  { name: "Operations", weight: 0.11, designation: "Operations Analyst", managers: ["Tanvi Kulkarni", "Yusuf Ali"] },
  { name: "Marketing", weight: 0.09, designation: "Marketing Associate", managers: ["Bhavna Shetty", "Omar Siddiqui"] },
  { name: "Finance", weight: 0.09, designation: "Finance Analyst", managers: ["Charu Malhotra", "Devesh Pillai"] },
  { name: "HR", weight: 0.08, designation: "HR Associate", managers: ["Ishita Gupta", "Ravi Krishnan"] },
];

const FIRST = ["Aanya", "Advait", "Akira", "Alia", "Amaan", "Anika", "Arjun", "Avni", "Ayaan", "Bina", "Chirag", "Dhruv", "Diya", "Eshan", "Fatima", "Gauri", "Hiten", "Ira", "Jai", "Kavya", "Kiaan", "Lavanya", "Madhav", "Mehr", "Mihir", "Naina", "Neel", "Ojas", "Pari", "Pranav", "Rhea", "Reyansh", "Saanvi", "Samar", "Tara", "Tejas", "Uma", "Vihaan", "Zara", "Yash"];
const LAST = ["Agarwal", "Bhat", "Chopra", "Das", "Desai", "Dutta", "Garg", "Hegde", "Jain", "Kapoor", "Khanna", "Lal", "Mathur", "Nair", "Pandey", "Patil", "Rana", "Saxena", "Sinha", "Tiwari", "Varma", "Wadhwa", "Zaveri", "Ghosh", "Mehta"];

/** mulberry32: a tiny seeded PRNG (deterministic, same sequence on every machine). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How a synthetic joiner works through their plan: most keep up, some slip, a few struggle. */
const STYLES = [
  { key: "steady", share: 0.64, pastDone: 0.97, currentDone: 0.45, managerNote: 0.95, survey: [4, 5] },
  { key: "slipping", share: 0.24, pastDone: 0.72, currentDone: 0.2, managerNote: 0.7, survey: [3, 4] },
  { key: "struggling", share: 0.12, pastDone: 0.5, currentDone: 0.05, managerNote: 0.45, survey: [2, 3] },
] as const;

export interface ScalePerson {
  id: string;
  name: string;
  department: string;
  managerId: string;
  manager: string;
  day: number;
  phase: Phase;
  progress: number;
  expected: number;
  score: number;
  band: Band;
  /** The biggest signal behind the score, e.g. "Behind schedule — 40% done vs 62% expected by today". */
  reason: string | null;
  overdueMandatory: number;
  /** Not joining / leaving: left out of averages and counts, counted as an early exit. */
  exit: ExitRecord["kind"] | null;
}

export interface ScaleDept {
  name: string;
  joiners: number;
  avgProgress: number;
  bands: Record<Band, number>;
  overdueMandatory: number;
  earlyExits: number;
}

export interface ScaleData {
  today: string;
  people: ScalePerson[];
  departments: ScaleDept[];
  /** The full summaries (tasks, signals), for the read-only profile. */
  summaries: Map<string, JoinerSummary>;
}

const phaseOf = (day: number): Phase => (day < 1 ? "pre" : day <= 30 ? "onboarding" : "post");

function topReason(s: JoinerSummary): string | null {
  const top = s.health.signals.filter((x) => x.key !== "floor").sort((a, b) => a.points - b.points)[0];
  return top ? `${top.label} — ${top.detail}` : null;
}

/** Build the synthetic organisation as of `today`. Pure and deterministic: same (today, seed) → same data. */
/** buildScale for the default seed, kept per date: the view, its hover warm-up and idle warm-up share one result. */
const built = new Map<string, ScaleData>();
export function scaleFor(today: string): ScaleData {
  let d = built.get(today);
  if (!d) {
    d = buildScale(today);
    if (built.size > 4) built.clear();
    built.set(today, d);
  }
  return d;
}

export function buildScale(today: string, seed: number = SCALE.SEED, count: number = SCALE.JOINERS): ScaleData {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const { templates, activities } = buildTemplates();
  const hrId = "scale_hr";
  const managers: Employee[] = SCALE_DEPARTMENTS.flatMap((d, di) =>
    d.managers.map((name, mi) => ({ id: `scale_mgr_${di}_${mi}`, name, department: d.name, designation: `${d.name} Lead`, manager_id: null, buddy_id: null, joining_date: null, role: "manager" as const, email: "" })),
  );
  const people: ScalePerson[] = [];
  const summaries = new Map<string, JoinerSummary>();
  const used = new Set<string>();
  // Departments by weight, rounded so the counts add up to `count` exactly.
  const sizes = SCALE_DEPARTMENTS.map((d) => Math.floor(d.weight * count));
  for (let i = 0; sizes.reduce((s, n) => s + n, 0) < count; i++) sizes[i % sizes.length]++;
  let n = 0;
  SCALE_DEPARTMENTS.forEach((dept, di) => {
    const tpl = matchTemplate({ department: dept.name, designation: dept.designation }, templates);
    const acts = activities.filter((a) => a.template_id === tpl.id);
    for (let k = 0; k < sizes[di]; k++) {
      n++;
      const id = `scale_${String(n).padStart(3, "0")}`;
      let name = `${pick(FIRST)} ${pick(LAST)}`;
      while (used.has(name)) name = `${pick(FIRST)} ${pick(LAST)}`;
      used.add(name);
      const mi = Math.floor(r() * dept.managers.length);
      const mgr = managers.find((m) => m.id === `scale_mgr_${di}_${mi}`);
      if (!mgr) throw new Error(`no manager ${di}_${mi}`);
      const day = SCALE.MIN_DAY + Math.floor(r() * (SCALE.MAX_DAY - SCALE.MIN_DAY + 1));
      const joiner: Employee = { id, name, department: dept.name, designation: dept.designation, manager_id: mgr.id, buddy_id: null, joining_date: addDays(today, -day), role: "joiner", email: "" };
      const roll = r();
      const style = roll < STYLES[0].share ? STYLES[0] : roll < STYLES[0].share + STYLES[1].share ? STYLES[1] : STYLES[2];
      const tasks: Task[] = generateTasks(joiner, acts, hrId).map((t) => {
        const past = t.due_date < today;
        const current = !past && t.start_date <= today;
        const done = past ? r() < style.pastDone : current ? r() < style.currentDone : false;
        if (done) {
          const on = past ? t.due_date : today;
          return { ...t, status: "completed", completed_at: `${on}T12:00:00.000Z`, updated_by: t.owner_id ?? "it", verified_by: "seed", verified_at: `${on}T12:00:00.000Z` };
        }
        return current || past ? { ...t, status: r() < 0.5 ? "in_progress" : "not_started" } : t;
      });
      const feedback: Feedback[] = [];
      if (day >= 14 && r() < style.managerNote) feedback.push({ id: `${id}_mn`, employee_id: id, author_id: mgr.id, kind: "manager_note", rating: null, text: "(synthetic)", created_at: addDays(today, -Math.max(1, day - 14)) });
      if (day > 30) feedback.push({ id: `${id}_s30`, employee_id: id, author_id: id, kind: "day30_survey", rating: pick(style.survey), text: "(synthetic)", created_at: addDays(today, -(day - 30)) });
      // A few early exits (about 4%): before Day 1 → not joining; after → leaving.
      const exit: ExitRecord | null =
        r() < 0.04
          ? { id: `${id}_exit`, employee_id: id, kind: day < 1 ? "not_joining" : "leaving", reason: pick(["offer_elsewhere", "personal", "relocation", "compensation"] as const), last_day: day < 1 ? null : addDays(today, 7), raised_by: hrId, raised_on: addDays(today, -2), status: "active", department: dept.name }
          : null;
      const snap = { today, employees: [joiner, mgr], tasks, feedback, quiz_attempts: [], pulses: [], exits: exit ? [exit] : [] } as unknown as Snapshot;
      const s = joinerSummary(snap, joiner);
      summaries.set(id, s);
      people.push({
        id,
        name,
        department: dept.name,
        managerId: mgr.id,
        manager: mgr.name,
        day,
        phase: phaseOf(day),
        progress: s.progress,
        expected: s.expected,
        score: s.health.score,
        band: s.health.band,
        reason: topReason(s),
        overdueMandatory: s.overdueMandatory.length,
        exit: exit?.kind ?? null,
      });
    }
  });
  return { today, people, departments: deptStats(people), summaries };
}

export function deptStats(people: ScalePerson[]): ScaleDept[] {
  return SCALE_DEPARTMENTS.map((d) => {
    const all = people.filter((p) => p.department === d.name);
    const active = all.filter((p) => !p.exit);
    const bands: Record<Band, number> = { on_track: 0, watch: 0, needs_support: 0 };
    for (const p of active) bands[p.band]++;
    return {
      name: d.name,
      joiners: active.length,
      avgProgress: active.length ? Math.round(active.reduce((s, p) => s + p.progress, 0) / active.length) : 0,
      bands,
      overdueMandatory: active.reduce((s, p) => s + p.overdueMandatory, 0),
      earlyExits: all.length - active.length,
    };
  });
}

// ------------------------------------------------------------------ filters
export interface FieldFilters {
  band: Band | "all";
  phase: Phase | "all";
  manager: string | "all";
  needsHelpOnly: boolean;
}
export const NO_FILTERS: FieldFilters = { band: "all", phase: "all", manager: "all", needsHelpOnly: false };

/** Active joiners of one department that match the filters (early exits are never on the field). */
export function filterPeople(people: ScalePerson[], dept: string, f: FieldFilters): ScalePerson[] {
  return people.filter(
    (p) =>
      p.department === dept &&
      !p.exit &&
      (f.band === "all" || p.band === f.band) &&
      (f.phase === "all" || p.phase === f.phase) &&
      (f.manager === "all" || p.managerId === f.manager) &&
      (!f.needsHelpOnly || p.band === "needs_support"),
  );
}

// ------------------------------------------------------------------ the people field (dot matrix)
/** Days per column, and the zones (one per phase) along the x axis, Day −14 → Day 90. */
export const FIELD = { DAYS_PER_COL: 2, GAP: 1 } as const;
export const FIELD_ZONES: { phase: Phase; label: string; from: number; to: number }[] = [
  { phase: "pre", label: "Pre-joining", from: SCALE.MIN_DAY, to: 0 },
  { phase: "onboarding", label: "Day 1–30", from: 1, to: 30 },
  { phase: "post", label: "Day 31–90", from: 31, to: SCALE.MAX_DAY },
];
const zoneCols = (z: (typeof FIELD_ZONES)[number]) => Math.ceil((z.to - z.from + 1) / FIELD.DAYS_PER_COL);

export interface FieldDot {
  id: string;
  col: number;
  row: number;
}
export interface FieldLayout {
  cols: number;
  rows: number;
  dots: FieldDot[];
  /** First column and width of each phase zone. */
  zones: { phase: Phase; label: string; col: number; cols: number }[];
}

const SEVERITY: Record<Band, number> = { needs_support: 0, watch: 1, on_track: 2 };

/** Column of a journey day: its phase zone, then DAYS_PER_COL days per column. */
export function columnOf(day: number): number {
  let col = 0;
  for (const z of FIELD_ZONES) {
    if (day <= z.to) return col + Math.floor((Math.max(day, z.from) - z.from) / FIELD.DAYS_PER_COL);
    col += zoneCols(z) + FIELD.GAP;
  }
  return col - FIELD.GAP - 1;
}

/**
 * One dot per joiner: column from the journey day, stacked from the bottom row up — on track at the bottom, needs
 * support on top, so the ones to look at stand out. `dots` is in reading order (left → right, top → bottom), which is
 * also the order of the list view and of Tab-less keyboard moves.
 */
export function fieldLayout(people: ScalePerson[]): FieldLayout {
  const zones: FieldLayout["zones"] = [];
  let col = 0;
  for (const z of FIELD_ZONES) {
    zones.push({ phase: z.phase, label: z.label, col, cols: zoneCols(z) });
    col += zoneCols(z) + FIELD.GAP;
  }
  const cols = col - FIELD.GAP;
  const byCol = new Map<number, ScalePerson[]>();
  for (const p of people) byCol.set(columnOf(p.day), [...(byCol.get(columnOf(p.day)) ?? []), p]);
  const rows = Math.max(6, ...[...byCol.values()].map((l) => l.length));
  const dots: FieldDot[] = [];
  for (const [c, list] of [...byCol.entries()].sort((a, b) => a[0] - b[0])) {
    const stack = [...list].sort((a, b) => SEVERITY[b.band] - SEVERITY[a.band] || b.score - a.score || a.id.localeCompare(b.id));
    // stack[0] sits on the bottom row (rows − 1).
    stack.forEach((p, i) => dots.push({ id: p.id, col: c, row: rows - 1 - i }));
  }
  dots.sort((a, b) => a.col - b.col || a.row - b.row);
  return { cols, rows, dots, zones };
}

/** Arrow-key move between dots: ←/→ to the nearest dot in the next column that has one, ↑/↓ within the column. */
export function neighbour(layout: FieldLayout, index: number, key: string): number {
  const { dots } = layout;
  if (!dots.length) return -1;
  if (index < 0 || index >= dots.length) return 0;
  const here = dots[index];
  if (key === "Home") return 0;
  if (key === "End") return dots.length - 1;
  if (key === "ArrowUp" || key === "ArrowDown") {
    const same = dots.map((d, i) => ({ d, i })).filter((x) => x.d.col === here.col);
    const pos = same.findIndex((x) => x.i === index);
    const next = same[pos + (key === "ArrowUp" ? -1 : 1)];
    return next ? next.i : index;
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const dir = key === "ArrowRight" ? 1 : -1;
    const cols = [...new Set(dots.map((d) => d.col))].sort((a, b) => a - b);
    const target = cols[cols.indexOf(here.col) + dir];
    if (target === undefined) return index;
    let best = -1;
    dots.forEach((d, i) => {
      if (d.col === target && (best < 0 || Math.abs(d.row - here.row) < Math.abs(dots[best].row - here.row))) best = i;
    });
    return best;
  }
  return index;
}

/** What hover / focus / the list say about a dot, in words (also the screen-reader text). */
export function describePerson(p: ScalePerson): string {
  const when = p.day < 1 ? `joins in ${1 - p.day} day${1 - p.day === 1 ? "" : "s"}` : `Day ${p.day}`;
  return `${p.name}, ${when}, ${p.progress}% done, ${BAND_LABEL[p.band]} (health ${p.score})${p.reason ? `. ${p.reason}` : ""}`;
}
