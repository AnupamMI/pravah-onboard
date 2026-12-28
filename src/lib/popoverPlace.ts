// Where an AI Control Room popover goes: toward empty space, never over another node's card or the core label.
// Pure and tested. Rects are in one coordinate space (the browser passes getBoundingClientRect values).
// Each node has an ordered list of preferred spots; the first that fits the panel's width and covers nothing it
// must not cover wins ("flip"); if none does, the spot covering the least.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Spot =
  | "right-top"
  | "right-bottom"
  | "right-center"
  | "left-top"
  | "left-bottom"
  | "left-center"
  | "above-center"
  | "above-start"
  | "above-end"
  | "below-center"
  | "below-start"
  | "below-end"
  | "over-center";

/** Preferred spots per node: side nodes open toward the centre (then above/below as needed), Helpdesk upward. */
export const SPOTS: Record<string, Spot[]> = {
  risk: ["right-top", "right-center", "below-start", "above-start"],
  journey: ["right-bottom", "right-center", "right-top", "above-start", "below-start"],
  nudge: ["left-top", "left-center", "below-end", "above-end"],
  insight: ["left-bottom", "left-center", "left-top", "above-end", "below-end"],
  triage: ["above-center", "above-start", "above-end", "below-center", "below-start", "below-end"],
  // The core: anchored on its label — over the blob, ending above the label (the pointer is on the core anyway).
  core: ["above-center", "right-center", "left-center", "below-center"],
};

const GAP = 10;

export function spotRect(spot: Spot, a: Rect, w: number, h: number): Rect {
  const cx = a.x + a.w / 2 - w / 2;
  const cy = a.y + a.h / 2 - h / 2;
  switch (spot) {
    case "right-top":
      return { x: a.x + a.w + GAP, y: a.y, w, h };
    case "right-bottom":
      return { x: a.x + a.w + GAP, y: a.y + a.h - h, w, h };
    case "right-center":
      return { x: a.x + a.w + GAP, y: cy, w, h };
    case "left-top":
      return { x: a.x - GAP - w, y: a.y, w, h };
    case "left-bottom":
      return { x: a.x - GAP - w, y: a.y + a.h - h, w, h };
    case "left-center":
      return { x: a.x - GAP - w, y: cy, w, h };
    case "above-center":
      return { x: cx, y: a.y - GAP - h, w, h };
    case "above-start":
      return { x: a.x, y: a.y - GAP - h, w, h };
    case "above-end":
      return { x: a.x + a.w - w, y: a.y - GAP - h, w, h };
    case "below-center":
      return { x: cx, y: a.y + a.h + GAP, w, h };
    case "below-start":
      return { x: a.x, y: a.y + a.h + GAP, w, h };
    case "below-end":
      return { x: a.x + a.w - w, y: a.y + a.h + GAP, w, h };
    case "over-center":
      return { x: cx, y: cy, w, h };
  }
}

export const overlap = (a: Rect, b: Rect, pad = 6) => {
  const w = Math.min(a.x + a.w, b.x + b.w + pad) - Math.max(a.x, b.x - pad);
  const h = Math.min(a.y + a.h, b.y + b.h + pad) - Math.max(a.y, b.y - pad);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * Pick the popover's rect. `anchor` is the node (or core) it belongs to; `avoid` are the other nodes' cards and the
 * core label; `bounds` is the horizontal room it may use (the panel). Vertical room is free: the popover may go
 * past the panel's top or bottom edge (over the page), never over a card or the label.
 */
export function placePopover(key: string, anchor: Rect, size: { w: number; h: number }, avoid: Rect[], bounds: { x: number; w: number }): { spot: Spot; rect: Rect } {
  let best: { spot: Spot; rect: Rect; cost: number } | null = null;
  for (const spot of SPOTS[key] ?? ["below-center"]) {
    const rect = spotRect(spot, anchor, size.w, size.h);
    const outside = Math.max(0, bounds.x - rect.x) + Math.max(0, rect.x + rect.w - (bounds.x + bounds.w));
    const cost = avoid.reduce((s, r) => s + overlap(rect, r), 0) + outside * size.h;
    if (cost === 0) return { spot, rect };
    if (!best || cost < best.cost) best = { spot, rect, cost };
  }
  return { spot: best!.spot, rect: best!.rect };
}
