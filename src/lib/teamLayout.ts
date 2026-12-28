// HR › AI Control Room: "the AI team lives inside the core". Pure and tested — geometry, the opening timeline, the
// open/closed state and the highlight rules. ControlRoom.tsx only draws what these functions return.
//
// Closed: only the core (the blob) is visible. Open: six cards — the Coordinator and the five agents — three on each
// side of the core, each joined to the core's edge by a line that ends in a port on the card.

export type TeamKey = "core" | "risk" | "journey" | "nudge" | "insight" | "triage";
/** Left column top → bottom, then right column top → bottom. Also the order the droplets leave the core. */
export const TEAM_ORDER: TeamKey[] = ["core", "risk", "journey", "nudge", "insight", "triage"];
const SIDE: Record<TeamKey, "left" | "right"> = { core: "left", risk: "left", journey: "left", nudge: "right", insight: "right", triage: "right" };
const ROW: Record<TeamKey, number> = { core: 0, risk: 1, journey: 2, nudge: 0, insight: 1, triage: 2 };

// Desktop stage (≥1024 px). The panel body is STAGE_H + STRIP_H tall in both states, so opening never shifts the page.
export const STAGE_H = 620;
export const STRIP_H = 150;
export const BODY_H = STAGE_H + STRIP_H;
export const CARD_W = 236;
export const CARD_H = 150;
export const CORE_PX = 300; // the core is drawn at this size and scaled
export const OPEN_SCALE = 0.8; // open: the core settles a little smaller ("it released the team") — less if space is tight
const CORE_EDGE = 0.47; // the visible blob's radius, as a share of its box
const ROWS_Y = [100, 310, 520];
const CLOSED_CY = 360; // closed: the core and its readout sit in the middle of the whole panel (stage + strip)
const OPEN_CY = 310;

export interface Pt {
  x: number;
  y: number;
}
export interface CardBox {
  key: TeamKey;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Centre of the card. */
  c: Pt;
  /** Where its line ends: the middle of the side that faces the core. */
  port: Pt;
}
export interface TeamLayout {
  /** `scale`: the open core's size (OPEN_SCALE, or smaller on a narrow stage so every line stays long enough). */
  core: { closed: Pt; open: Pt; edge: number; scale: number };
  cards: Record<TeamKey, CardBox>;
  /** Line from the open core's edge to each card's port. */
  lines: Record<TeamKey, { from: Pt; to: Pt; len: number }>;
}

export function teamLayout(width: number): TeamLayout {
  const cx = width / 2;
  const colX = Math.max(CARD_W / 2 + 16, width * 0.14);
  const gap = cx - (colX + CARD_W / 2); // from the inner edge of a card column to the middle
  const scale = Math.max(0.5, Math.min(OPEN_SCALE, (gap - 56) / (CORE_PX * CORE_EDGE)));
  const edge = CORE_PX * CORE_EDGE * scale + 4;
  const open = { x: cx, y: OPEN_CY };
  const cards = {} as Record<TeamKey, CardBox>;
  const lines = {} as TeamLayout["lines"];
  for (const key of TEAM_ORDER) {
    const left = SIDE[key] === "left";
    const c = { x: left ? colX : width - colX, y: ROWS_Y[ROW[key]] };
    const box = { key, x: c.x - CARD_W / 2, y: c.y - CARD_H / 2, w: CARD_W, h: CARD_H, c, port: { x: left ? c.x + CARD_W / 2 : c.x - CARD_W / 2, y: c.y } };
    cards[key] = box;
    const dx = box.port.x - open.x;
    const dy = box.port.y - open.y;
    const d = Math.hypot(dx, dy) || 1;
    const from = { x: open.x + (dx / d) * edge, y: open.y + (dy / d) * edge };
    lines[key] = { from, to: box.port, len: Math.hypot(box.port.x - from.x, box.port.y - from.y) };
  }
  return { core: { closed: { x: cx, y: CLOSED_CY }, open, edge, scale }, cards, lines };
}

// ------------------------------------------------------------------ the opening timeline (ms)
// a. 0–300: the core squashes and ripples, and rises to its open place.
// b. droplet i leaves at 220 + 60·i and travels 400 ms on a curve; its line draws behind it.
// c. it grows into its card (300 ms, circle → card), then the number counts up from 00.
// d. 700–1150: the core settles smaller. Closing plays the same timeline backwards.
export const OPEN_MS = 1420;
const DROP_START = 220;
const STAGGER = 60;
const DROP_MS = 400;
const CARD_MS = 300;
const COUNT_DELAY = 120;
const COUNT_MS = 380;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

export interface CardPhase {
  /** 0 → 1: droplet travelling (and its line drawing). */
  drop: number;
  /** 0 → 1: droplet growing into the card. */
  card: number;
  /** 0 → 1: the hero number counting up. */
  count: number;
}
export function cardPhase(p: number, i: number): CardPhase {
  const start = DROP_START + STAGGER * i;
  const cardStart = start + DROP_MS;
  return {
    drop: easeInOut(clamp01((p - start) / DROP_MS)),
    card: easeOut(clamp01((p - cardStart) / CARD_MS)),
    count: easeOut(clamp01((p - cardStart - COUNT_DELAY) / COUNT_MS)),
  };
}

/** The core's centre and transform at time p: squash/ripple first, then it settles smaller. */
export function corePhase(p: number, layout: TeamLayout): { at: Pt; scale: number; sx: number; sy: number } {
  const rise = easeInOut(clamp01(p / 400));
  const squash = p > 0 && p < 300 ? Math.sin((Math.PI * p) / 300) * 0.07 : 0;
  const settle = easeInOut(clamp01((p - 700) / 450));
  const { closed, open } = layout.core;
  return { at: { x: closed.x + (open.x - closed.x) * rise, y: closed.y + (open.y - closed.y) * rise }, scale: 1 - (1 - layout.core.scale) * settle, sx: 1 + squash, sy: 1 - squash };
}

/** A droplet's position: a curve from the core's centre to the card's centre, bowing away from the middle. */
export function dropletAt(t: number, from: Pt, to: Pt): Pt {
  const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 70 };
  const u = 1 - t;
  return { x: u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x, y: u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y };
}

/** Count-up: 00 → the real value (never past it, never a made-up number on the way except the count itself). */
export const countUp = (value: number, t: number) => Math.round(value * clamp01(t));

// ------------------------------------------------------------------ open / closed state
export const TEAM_STORAGE_KEY = "pravah.ai-team.open";
/** ?team=open / ?team=closed win; otherwise what this session last chose; otherwise closed. */
export function initialTeamOpen(search: string, read: () => string | null): boolean {
  const q = new URLSearchParams(search).get("team");
  if (q === "open") return true;
  if (q === "closed") return false;
  try {
    return read() === "1";
  } catch {
    return false; // storage blocked: closed
  }
}

// ------------------------------------------------------------------ highlight: one card at a time
export type CardLook = "lifted" | "dimmed" | "normal";
/** With nothing active every card is normal; with one active, that one lifts and all others dim. */
export const cardLook = (active: TeamKey | null, key: TeamKey): CardLook => (active === null ? "normal" : active === key ? "lifted" : "dimmed");
