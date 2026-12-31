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
  "box-pre": { x: 334, y: 632 },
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
    at: { x: 1195, y: 735 },
    labelAt: { x: 1195, y: 655 },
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
/** Parts of the viewport covered by something (the phone's Objectives sheet): the map treats the rest as visible. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const visible = (vp: Box, ins: Insets) => ({ l: ins.left, t: ins.top, w: Math.max(1, vp.w - ins.left - ins.right), h: Math.max(1, vp.h - ins.top - ins.bottom) });

/** The scale at which the whole world fits the visible area (contain). */
export const fitScale = (vp: Box, ins: Insets = NO_INSETS) => {
  const v = visible(vp, ins);
  return Math.min(v.w / WORLD.W, v.h / WORLD.H);
};
/** Zoom limits: out to the whole world (fit), in to 2.5× that — and never less than 1.2× the picture's own size, so
 *  phones can zoom in far enough to tap a stop. */
export function zoomLimits(vp: Box, ins: Insets = NO_INSETS): { min: number; max: number } {
  const min = fitScale(vp, ins);
  return { min, max: Math.max(min * 2.5, 1.2) };
}
const clampScale = (s: number, vp: Box, ins: Insets) => {
  const { min, max } = zoomLimits(vp, ins);
  return Math.min(max, Math.max(min, s));
};
/** Slack at the edges: the picture's edge can be pulled this far inside the visible area, so whatever is near an
 *  edge (or under the map's buttons) can be dragged clear. */
export const EDGE_PAD = 60;
/** Hard bounds for one axis: where the picture may sit so every part of it can reach the visible area (with the
 *  slack above); when it's well inside the visible area it's centred. */
function axisBounds(size: number, s: number, start: number, span: number): [number, number] {
  const content = size * s;
  if (content <= span - 2 * EDGE_PAD) {
    const c = start + (span - content) / 2;
    return [c, c];
  }
  return [start + span - content - EDGE_PAD, start + EDGE_PAD];
}
export function bounds(s: number, vp: Box, ins: Insets = NO_INSETS): { x: [number, number]; y: [number, number] } {
  const v = visible(vp, ins);
  return { x: axisBounds(WORLD.W, s, v.l, v.w), y: axisBounds(WORLD.H, s, v.t, v.h) };
}
const clamp = (n: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, n));
/** Keep the view inside the bounds (and the scale inside the limits). */
export function clampView(v: View, vp: Box, ins: Insets = NO_INSETS): View {
  const s = clampScale(v.s, vp, ins);
  const b = bounds(s, vp, ins);
  return { s, x: clamp(v.x, b.x), y: clamp(v.y, b.y) };
}
/** Rubber band: how far past an edge the picture shows when dragged `d` pixels beyond it (gives way, never stops). */
export const RUBBER = 140;
export const rubber = (d: number) => (d <= 0 ? 0 : (d * RUBBER) / (d + RUBBER));
/** Soft bounds while dragging: inside the bounds the view follows the finger; past them it stretches. */
export function softView(v: View, vp: Box, ins: Insets = NO_INSETS): View {
  const b = bounds(v.s, vp, ins);
  const soft = (n: number, [lo, hi]: [number, number]) => (n > hi ? hi + rubber(n - hi) : n < lo ? lo - rubber(lo - n) : n);
  return { s: v.s, x: soft(v.x, b.x), y: soft(v.y, b.y) };
}
/** Zoom by `factor` keeping the point under (cx, cy) where it is (wheel, pinch, double-click, + / −). */
export function zoomAt(v: View, factor: number, cx: number, cy: number, vp: Box, ins: Insets = NO_INSETS): View {
  const s = clampScale(v.s * factor, vp, ins);
  const k = s / v.s;
  return clampView({ s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, vp, ins);
}
/** Centre a picture point in the visible area (Centre on me, flying to a stop); near the edges it stops at the edge. */
export function centreOn(p: Pt, s: number, vp: Box, ins: Insets = NO_INSETS): View {
  const v = visible(vp, ins);
  const sc = clampScale(s, vp, ins);
  return clampView({ s: sc, x: v.l + v.w / 2 - p.x * sc, y: v.t + v.h / 2 - p.y * sc }, vp, ins);
}
/** The whole world, centred in the visible area (Fit map, and the first frame when the map opens). */
export function fitView(vp: Box, ins: Insets = NO_INSETS): View {
  const v = visible(vp, ins);
  const s = fitScale(vp, ins);
  return { s, x: v.l + (v.w - WORLD.W * s) / 2, y: v.t + (v.h - WORLD.H * s) / 2 };
}
/** A comfortable zoom for flying to the pin: 1.4× the whole-world view, and at least 0.75 so stops stay big enough
 *  to tap on a phone; within the limits. */
export const comfortScale = (vp: Box, ins: Insets = NO_INSETS) => clampScale(Math.max(fitScale(vp, ins) * 1.4, 0.75), vp, ins);
/** Is a picture point inside the visible area (with a margin)? */
export function inView(p: Pt, v: View, vp: Box, ins: Insets = NO_INSETS, margin = 48): boolean {
  const a = visible(vp, ins);
  const x = p.x * v.s + v.x;
  const y = p.y * v.s + v.y;
  return x >= a.l + margin && x <= a.l + a.w - margin && y >= a.t + margin && y <= a.t + a.h - margin;
}

// ------------------------------------------------------------------ markers and labels
/** Markers (stops, chests, labels, the pin) keep a constant size on screen from this zoom up; below it they shrink
 *  with the map (down to a quarter), so how they sit relative to each other is the same at every zoom up to here,
 *  and only gets roomier above. That's why one geometry check (at REF_SCALE) covers every zoom. */
export const REF_SCALE = 0.75;
export const markerK = (s: number) => Math.min(1, Math.max(0.25, s / REF_SCALE));
/** Region labels are hidden when zoomed in close (the stops matter then, and the label would crowd them). */
export const LABEL_HIDE_SCALE = 1.3;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const overlaps = (a: Rect, b: Rect, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/** Rough width of a label at full marker size: region labels are 13 px bold; chips are 12 px semibold uppercase with
 *  letter-spacing (a little wider), plus padding and border. A slight overestimate on purpose. */
export const chipWidth = (text: string, upper = false) => Math.ceil(text.length * (upper ? 8.4 : 7.4) + 22);
export const CHIP_H = 26;
const centred = (p: Pt, w: number, h: number): Rect => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });
const ref = (p: Pt): Pt => ({ x: p.x * REF_SCALE, y: p.y * REF_SCALE });
/** Every stop, chest and the finish as boxes on screen at REF_SCALE. */
export function nodeRects(): Rect[] {
  return NODES.map((n, i) => {
    const p = ref(NODE_POINTS[i]);
    return n.kind === "stop" ? centred(p, 36, 36) : n.kind === "box" ? centred(p, 56, 48) : centred(p, 40, 40);
  });
}
/** Region labels as boxes on screen at REF_SCALE. */
export const regionLabelRects = (): Rect[] => REGIONS.map((r) => centred(ref(r.labelAt), chipWidth(r.label), CHIP_H));

/** A label beside a marker goes in the first spot, in order of preference, that clears everything else. A spot puts
 *  the label's left edge at (−ax × its width + nx) and its top at dy, in px from the marker's point at full size
 *  (ax 0.5 = centred over the point). */
export interface ChipSpot {
  ax: number;
  nx: number;
  dy: number;
}
export const chipOffset = (spot: ChipSpot, w: number) => ({ dx: -spot.ax * w + spot.nx, dy: spot.dy });
export function chipRect(at: Pt, spot: ChipSpot, text: string): Rect {
  const w = chipWidth(text, true);
  const p = ref(at);
  const o = chipOffset(spot, w);
  return { x: p.x + o.dx, y: p.y + o.dy, w, h: CHIP_H };
}
function placeChip(at: Pt, spots: ChipSpot[], text: string, obstacles: Rect[]): ChipSpot {
  return spots.find((spot) => !obstacles.some((o) => overlaps(chipRect(at, spot, text), o, 2))) ?? spots[0];
}

/** The pin (picture 64 × 69 px, standing on its point) and its "… is here · Day N" chip: just above, centred; then
 *  shifted sideways; then higher; then below; then beside. */
export const PIN_SIZE = { w: 64, h: 69 } as const;
const abovePin = (lift: number) => -PIN_SIZE.h - 6 - CHIP_H - lift;
export const PIN_CHIP_SPOTS: ChipSpot[] = [
  ...[0, 34, 68].flatMap((lift) => [
    { ax: 0.5, nx: 0, dy: abovePin(lift) },
    { ax: 0, nx: -14, dy: abovePin(lift) },
    { ax: 1, nx: 14, dy: abovePin(lift) },
  ]),
  ...[0, 34].flatMap((drop) => [
    { ax: 0.5, nx: 0, dy: 8 + drop },
    { ax: 0, nx: -14, dy: 8 + drop },
    { ax: 1, nx: 14, dy: 8 + drop },
  ]),
  { ax: 1, nx: -PIN_SIZE.w / 2 - 6, dy: -PIN_SIZE.h / 2 - CHIP_H / 2 },
  { ax: 0, nx: PIN_SIZE.w / 2 + 6, dy: -PIN_SIZE.h / 2 - CHIP_H / 2 },
];
/** The pin itself as a box at REF_SCALE (it stands on its point). */
export function pinRect(pin: Pt): Rect {
  const p = ref(pin);
  return { x: p.x - PIN_SIZE.w / 2, y: p.y - PIN_SIZE.h, w: PIN_SIZE.w, h: PIN_SIZE.h };
}

/** The "Next objective" label on a stop (36 px): above, then below (centred, then to either side), then further out,
 *  then beside. */
export const OBJECTIVE_TEXT = "Next objective";
const sides = (dy: number): ChipSpot[] => [
  { ax: 0.5, nx: 0, dy },
  { ax: 0, nx: -12, dy },
  { ax: 1, nx: 12, dy },
];
export const OBJECTIVE_SPOTS: ChipSpot[] = [
  ...sides(-18 - 7 - CHIP_H),
  ...sides(18 + 7),
  ...sides(-18 - 7 - CHIP_H - 30),
  ...sides(18 + 7 + 30),
  // Beside it: close, then clear of a pin standing just below or above the stop (the pin is 64 px wide).
  ...[18 + 9, PIN_SIZE.w / 2 + 10].flatMap((gap) =>
    [-CHIP_H / 2, -CHIP_H - 6, 6].flatMap((dy) => [
      { ax: 0, nx: gap, dy },
      { ax: 1, nx: -gap, dy },
    ]),
  ),
];
/** Where both labels go for one joiner. The pin's chip first (it matters most): clear of every stop, chest and region
 *  label. Then the objective's: clear of all that, the pin and the pin's chip — or, if there's no room anywhere near
 *  (the road is crowded there), none: the stop keeps its dashed ring and the Objectives list still marks it "Next". */
export function placeLabels(pin: Pt, pinText: string, objectiveIndex: number | null): { pin: ChipSpot; objective: ChipSpot | null } {
  const base = [...nodeRects(), ...regionLabelRects()];
  const pinSpot = placeChip(pin, PIN_CHIP_SPOTS, pinText, base);
  if (objectiveIndex === null) return { pin: pinSpot, objective: null };
  const at = NODE_POINTS[objectiveIndex];
  const obstacles = [...base.filter((_, k) => k !== objectiveIndex), pinRect(pin), chipRect(pin, pinSpot, pinText)];
  const objective = OBJECTIVE_SPOTS.find((spot) => !obstacles.some((o) => overlaps(chipRect(at, spot, OBJECTIVE_TEXT), o, 2))) ?? null;
  return { pin: pinSpot, objective };
}

/** The map's buttons (zoom, Centre on me, Fit map) sit in the bottom-right corner of the visible area, where the
 *  picture is sea: no stop is under them at the whole-world view. Size in px, with its margin. */
export const CONTROLS = { w: 250, h: 104, margin: 12 } as const;
/** On a phone they are one row (zoom in, zoom out, Centre on me, Fit map), so they stay clear of the strip of world
 *  above the sheet. */
export const CONTROLS_PHONE = { w: 350, h: 44, margin: 12 } as const;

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
