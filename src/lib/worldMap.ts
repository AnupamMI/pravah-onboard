// The game-style journey map (src/components/WorldMap.tsx): ONE config for where everything sits on the world picture
// (public/map/map-world.webp, 1672 × 941), plus the rules the map draws from — all pure, so they're tested without a
// browser. States, chests and rewards are the existing ones (src/lib/journeyMap.ts); the next objective is the same
// pick as Home (src/lib/nextObjective.ts). No points, scores or leaderboards: everything comes from this joiner's own
// tasks.
import { ACTIVITY_KEYS, type ActivityKey } from "@/data/plan";
import { MAP_STAGES, mapNodes, stopState, type MapNode, type Pt, type StopState } from "./journeyMap";
import type { JourneyRow } from "./journeyView";
import { pickNextObjective } from "./nextObjective";
import type { Task } from "./types";

export const WORLD = { W: 1672, H: 941, src: "/map/map-world.webp", small: "/map/map-world-small.webp", smallScale: 836 / 1672 } as const;

export type NodeId = ActivityKey | "box-pre" | "box-d30" | "box-d45" | "box-d90" | "finish";
export const nodeId = (n: MapNode): NodeId => (n.kind === "stop" ? n.key : n.kind === "box" ? (`box-${n.box.id}` as NodeId) : "finish");

/** Where each stop, chest and the finish sit on the picture (its own pixels), on open grass, in path order. Checked
 *  by eye against the picture: the road winds from the camp's fire, along the plaza, up the lawn by the town, behind
 *  the workshop and up the rocks to the summit. */
export const NODE_XY: Record<NodeId, Pt> = {
  // Pre-joining Camp
  joining_docs: { x: 235, y: 822 },
  welcome_email: { x: 335, y: 838 },
  manager_brief: { x: 445, y: 816 },
  success_measures: { x: 600, y: 768 },
  mgr_buddy_calls: { x: 580, y: 692 },
  readiness: { x: 462, y: 670 },
  "box-pre": { x: 340, y: 628 },
  // Understand & Connect Town
  welcome_essentials: { x: 400, y: 604 },
  business_orientation: { x: 530, y: 638 },
  workspace_setup: { x: 665, y: 660 },
  buddy_lunch: { x: 725, y: 728 },
  support_directory: { x: 805, y: 770 },
  posh_pii: { x: 852, y: 700 },
  job_training: { x: 868, y: 622 },
  kra: { x: 880, y: 545 },
  role_shadowing: { x: 872, y: 468 },
  functional_overview: { x: 870, y: 392 },
  cohort_ceo: { x: 885, y: 318 },
  go_live: { x: 960, y: 293 },
  "box-d30": { x: 1040, y: 330 },
  // Build Workshop
  survey30: { x: 1090, y: 250 },
  skip_level: { x: 1215, y: 262 },
  "box-d45": { x: 1310, y: 300 },
  // Contribute Summit
  milestone90: { x: 1420, y: 300 },
  "box-d90": { x: 1440, y: 235 },
  survey90: { x: 1340, y: 225 },
  finish: { x: 1290, y: 172 },
};

export type RegionId = (typeof MAP_STAGES)[number]["id"];
export interface Region {
  id: RegionId;
  label: string;
  /** The landmark picture and where it stands (its centre, picture pixels; drawn ~130 px wide). */
  landmark: string;
  at: Pt;
  /** Where the label chip sits. */
  labelAt: Pt;
  /** Fog: soft blobs that cover the region while it isn't reached (centre + radius, picture pixels). */
  fog: { x: number; y: number; r: number }[];
}
export const REGIONS: Region[] = [
  { id: "pre", label: "Pre-joining Camp", landmark: "/map/map-camp.webp", at: { x: 95, y: 455 }, labelAt: { x: 120, y: 540 }, fog: [] },
  {
    id: "m1",
    label: "Understand & Connect Town",
    landmark: "/map/map-town.webp",
    at: { x: 250, y: 300 },
    labelAt: { x: 250, y: 215 },
    fog: [
      { x: 520, y: 430, r: 230 },
      { x: 300, y: 330, r: 150 },
      { x: 770, y: 720, r: 120 },
      { x: 875, y: 470, r: 140 },
      { x: 930, y: 310, r: 100 },
    ],
  },
  {
    id: "m2",
    label: "Build Workshop",
    landmark: "/map/map-workshop.webp",
    at: { x: 1170, y: 720 },
    labelAt: { x: 1170, y: 640 },
    fog: [
      { x: 1140, y: 420, r: 230 },
      { x: 1150, y: 260, r: 110 },
      { x: 1300, y: 520, r: 170 },
      { x: 1170, y: 690, r: 120 },
    ],
  },
  {
    id: "m3",
    label: "Contribute Summit",
    landmark: "/map/map-summit.webp",
    at: { x: 1580, y: 560 },
    labelAt: { x: 1580, y: 470 },
    fog: [
      { x: 1440, y: 130, r: 170 },
      { x: 1390, y: 260, r: 120 },
      { x: 1580, y: 220, r: 130 },
      { x: 1580, y: 540, r: 110 },
    ],
  },
];
export const CHEST_IMG = { open: "/map/chest-open.webp", closed: "/map/chest-closed.webp" } as const;
export const PIN_IMG = "/map/player-pin.webp";

// ------------------------------------------------------------------ the road
/** A smooth road through the points (Catmull-Rom as cubic Béziers), in picture pixels. */
export function roadPath(points: Pt[]): string {
  if (!points.length) return "";
  const r = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${r(points[0].x)} ${r(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    d += ` C ${r(p1.x + (p2.x - p0.x) / 6)} ${r(p1.y + (p2.y - p0.y) / 6)} ${r(p2.x - (p3.x - p1.x) / 6)} ${r(p2.y - (p3.y - p1.y) / 6)} ${r(p2.x)} ${r(p2.y)}`;
  }
  return d;
}
export const NODES = mapNodes();
export const NODE_POINTS: Pt[] = NODES.map((n) => NODE_XY[nodeId(n)]);
export const ROAD = roadPath(NODE_POINTS);

// ------------------------------------------------------------------ the player, the objective and the route
/** The pin: just past the stop the joiner has reached (`at` from hereAfter), a third of the way to the next node;
 *  before the first stop, just short of it. */
export function playerPoint(at: number, pts: Pt[] = NODE_POINTS): Pt {
  if (at < 0) return { x: pts[0].x - 60, y: pts[0].y + 10 };
  const a = pts[at];
  const b = pts[Math.min(at + 1, pts.length - 1)];
  return { x: Math.round(a.x + (b.x - a.x) / 3), y: Math.round(a.y + (b.y - a.y) / 3) };
}

/** The region the player is in (the stage of the node they've reached; the camp before the first stop). */
export function playerRegion(at: number, nodes: MapNode[] = NODES): RegionId {
  return at < 0 ? "pre" : (nodes[at].stage as RegionId);
}

/** Fog of war: regions after the player's are dimmed; it clears region by region as the joiner moves on. */
export function foggedRegions(at: number, nodes: MapNode[] = NODES): RegionId[] {
  const here = REGIONS.findIndex((r) => r.id === playerRegion(at, nodes));
  return REGIONS.slice(here + 1).map((r) => r.id);
}

/** The next objective — the same pick as Home — and its stop on the map (null when it's a task with no stop, such
 *  as a department's own training). */
export function mapObjective(tasks: Task[], today: string): { pick: ReturnType<typeof pickNextObjective>; key: ActivityKey | null; index: number } {
  const pick = pickNextObjective(tasks, today);
  const suffix = pick ? pick.task.id.slice(pick.task.id.lastIndexOf("__") + 2) : "";
  const key = (ACTIVITY_KEYS as readonly string[]).includes(suffix) ? (suffix as ActivityKey) : null;
  return { pick, key, index: key ? NODES.findIndex((n) => n.kind === "stop" && n.key === key) : -1 };
}

/** The route from the pin to the objective, along the road (forwards, or back to an earlier stop that's overdue). */
export function routePoints(at: number, target: number, pts: Pt[] = NODE_POINTS): Pt[] {
  if (target < 0) return [];
  const start = playerPoint(at, pts);
  if (target > at) return [start, ...pts.slice(at + 1, target + 1)];
  // Back along the road: from the node it's on, down to the objective.
  const back: Pt[] = [];
  for (let i = Math.max(at, 0); i >= target; i--) back.push(pts[i]);
  return [start, ...back];
}

// ------------------------------------------------------------------ quest log
export interface Quest {
  key: ActivityKey;
  index: number;
  title: string;
  state: StopState;
  due: string | null;
  start: string | null;
}
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** "Objectives": overdue first (oldest due first), then this week (open or opening within 7 days), then coming up
 *  (later, by start). Done steps aren't listed. */
export function questLog(rows: JourneyRow[], today: string): { overdue: Quest[]; week: Quest[]; coming: Quest[] } {
  const weekEnd = addDays(today, 7);
  const qs: Quest[] = rows.map((r) => ({ key: r.key, index: NODES.findIndex((n) => n.kind === "stop" && n.key === r.key), title: r.title, state: stopState(r, today), due: r.due_date, start: r.start_date }));
  const open = qs.filter((q) => q.state !== "completed" && q.state !== "verified");
  const byDue = (a: Quest, b: Quest) => (a.due ?? "").localeCompare(b.due ?? "") || a.index - b.index;
  const overdue = open.filter((q) => q.state === "overdue").sort(byDue);
  const rest = open.filter((q) => q.state !== "overdue");
  const week = rest.filter((q) => !q.start || q.start <= weekEnd).sort(byDue);
  const coming = rest.filter((q) => q.start && q.start > weekEnd).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.index - b.index);
  return { overdue, week, coming };
}

// ------------------------------------------------------------------ pan and zoom
export interface View {
  x: number;
  y: number;
  s: number;
}
export interface Box {
  w: number;
  h: number;
}
/** Zoom limits for a viewport: out to where the picture just covers it, in to 2.4× that (and at least 1.4×). */
export function zoomLimits(vp: Box): { min: number; max: number } {
  const min = Math.max(vp.w / WORLD.W, vp.h / WORLD.H);
  return { min, max: Math.max(min * 2.4, 1.4) };
}
/** Keep the picture covering the viewport: no grey edges, scale within the limits. */
export function clampView(v: View, vp: Box): View {
  const { min, max } = zoomLimits(vp);
  const s = Math.min(max, Math.max(min, v.s));
  const x = Math.min(0, Math.max(vp.w - WORLD.W * s, v.x));
  const y = Math.min(0, Math.max(vp.h - WORLD.H * s, v.y));
  return { x, y, s };
}
/** Zoom by `factor` keeping the point under (cx, cy) where it is (wheel, pinch, + / −). */
export function zoomAt(v: View, factor: number, cx: number, cy: number, vp: Box): View {
  const { min, max } = zoomLimits(vp);
  const s = Math.min(max, Math.max(min, v.s * factor));
  const k = s / v.s;
  return clampView({ s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, vp);
}
/** Centre a picture point in the viewport (Centre on me, flying to an objective). */
export function centreOn(p: Pt, s: number, vp: Box): View {
  return clampView({ s, x: vp.w / 2 - p.x * s, y: vp.h / 2 - p.y * s }, vp);
}

// ------------------------------------------------------------------ mini-map
export const MINI = { w: 320, h: 200 } as const;
/** The mini-map's crop of the small picture: where to put it so `p` sits in the middle (kept inside the picture),
 *  and where `p` and any other point land on the card. */
export function miniCrop(p: Pt, box: Box = MINI, scale: number = WORLD.smallScale): { left: number; top: number; at: (q: Pt) => Pt } {
  const W = WORLD.W * scale;
  const H = WORLD.H * scale;
  const left = Math.min(0, Math.max(box.w - W, box.w / 2 - p.x * scale));
  const top = Math.min(0, Math.max(box.h - H, box.h / 2 - p.y * scale));
  return { left, top, at: (q) => ({ x: q.x * scale + left, y: q.y * scale + top }) };
}
export const insideBox = (q: Pt, box: Box = MINI, pad = 10) => q.x >= pad && q.y >= pad && q.x <= box.w - pad && q.y <= box.h - pad;
/** Where the edge pointer goes for a point outside the card: on the line from `from` towards it, kept inside the
 *  card's margins (clear of the ring and the hint); `angle` in degrees (0 = right, 90 = down). */
export function edgePoint(from: Pt, to: Pt, box: Box = MINI, pad = { x: 36, top: 22, bottom: 60 }): Pt & { angle: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const lo = { x: pad.x, y: pad.top };
  const hi = { x: box.w - pad.x, y: box.h - pad.bottom };
  // Furthest along the ray that stays inside [lo, hi].
  let t = Infinity;
  if (dx > 0) t = Math.min(t, (hi.x - from.x) / dx);
  if (dx < 0) t = Math.min(t, (lo.x - from.x) / dx);
  if (dy > 0) t = Math.min(t, (hi.y - from.y) / dy);
  if (dy < 0) t = Math.min(t, (lo.y - from.y) / dy);
  if (!Number.isFinite(t)) t = 0;
  const x = Math.min(hi.x, Math.max(lo.x, from.x + dx * t));
  const y = Math.min(hi.y, Math.max(lo.y, from.y + dy * t));
  return { x: Math.round(x), y: Math.round(y), angle: Math.round(angle) };
}

// ------------------------------------------------------------------ keyboard
/** M opens and closes the map — except while typing. */
export function isTypingTarget(el: { tagName?: string; isContentEditable?: boolean; getAttribute?: (n: string) => string | null } | null): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return !!el.isContentEditable || el.getAttribute?.("role") === "textbox";
}
export const isMapKey = (e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) => (e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey;

/** Arrow keys walk the road: → / ↓ to the next node, ← / ↑ back, Home / End to the ends (wrapping). */
export function stepNode(i: number, key: string, count: number = NODES.length): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") return (i + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (i - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
