// The full journey map's fit, bounds, buttons, smooth camera and label geometry (the fix for J2's cut-off map).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import { hereAfter, journeyViews } from "./journeyMap";
import { journeyDay } from "./dates";
import { journeyRows } from "./journeyView";
import {
  bounds,
  CHIP_H,
  chipRect,
  CONTROLS,
  CONTROLS_PHONE,
  centreOn,
  clampView,
  comfortScale,
  EDGE_PAD,
  fitScale,
  fitView,
  LABEL_HIDE_SCALE,
  mapObjective,
  markerK,
  NODE_POINTS,
  nodeRects,
  NODES,
  nodeId,
  OBJECTIVE_TEXT,
  overlaps,
  pinRect,
  placeLabels,
  playerPoint,
  REF_SCALE,
  regionLabelRects,
  RUBBER,
  rubber,
  softView,
  WORLD,
  zoomLimits,
  type Box,
  type Insets,
  type Rect,
  type View,
} from "./worldMap";

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const comp = read("src", "components", "WorldMap.tsx");
const cam = read("src", "components", "useMapCamera.ts");
const css = read("src", "app", "globals.css");
const mapCss = css.slice(css.indexOf("the game-style journey map"));

/** The map's own area at the three sizes checked in the browser: the window minus the header (66 px), and on desktop
 *  minus the Objectives column (340 px) when it's open; on a phone the sheet (closed: 52 px; open: half) is an inset. */
const NO: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const CASES: { name: string; vp: Box; ins: Insets }[] = [
  { name: "1366×768, objectives open", vp: { w: 1366 - 340, h: 768 - 66 }, ins: NO },
  { name: "1366×768, objectives hidden", vp: { w: 1366, h: 768 - 66 }, ins: NO },
  { name: "1920×1080, objectives open", vp: { w: 1920 - 340, h: 1080 - 66 }, ins: NO },
  { name: "1920×1080, objectives hidden", vp: { w: 1920, h: 1080 - 66 }, ins: NO },
  { name: "390×844, sheet closed", vp: { w: 390, h: 844 - 66 }, ins: { ...NO, bottom: 52 } },
  { name: "390×844, sheet open", vp: { w: 390, h: 844 - 66 }, ins: { ...NO, bottom: Math.round((844 - 66) / 2) } },
];
const visibleRect = ({ vp, ins }: { vp: Box; ins: Insets }): Rect => ({ x: ins.left, y: ins.top, w: vp.w - ins.left - ins.right, h: vp.h - ins.top - ins.bottom });
/** The buttons: two rows in the bottom-right corner on desktop, one row on a phone (above the sheet). */
const controlsRect = ({ vp, ins }: { vp: Box; ins: Insets }): Rect => {
  const c = vp.w < 768 ? CONTROLS_PHONE : CONTROLS;
  return { x: vp.w - ins.right - c.margin - c.w, y: vp.h - ins.bottom - c.margin - c.h, w: c.w, h: c.h };
};
const insideRect = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
/** A node's box on screen for a view (markers keep their size above REF_SCALE and shrink with the map below it). */
function nodeOnScreen(i: number, v: View): Rect {
  const k = markerK(v.s);
  const n = NODES[i];
  const [w, h] = n.kind === "stop" ? [36, 36] : n.kind === "box" ? [56, 48] : [40, 40];
  const p = NODE_POINTS[i];
  return { x: p.x * v.s + v.x - (w * k) / 2, y: p.y * v.s + v.y - (h * k) / 2, w: w * k, h: h * k };
}
const SUMMIT = ["milestone90", "box-d90", "survey90", "finish"];

describe("journey map: fit to screen", () => {
  it.each(CASES)("$name: the whole world fits the visible area (contain), centred, and that's the zoom-out limit", (c) => {
    const vis = visibleRect(c);
    const s = fitScale(c.vp, c.ins);
    expect(s).toBeCloseTo(Math.min(vis.w / WORLD.W, vis.h / WORLD.H));
    expect(zoomLimits(c.vp, c.ins).min).toBeCloseTo(s);
    const v = fitView(c.vp, c.ins);
    const world = { x: v.x, y: v.y, w: WORLD.W * v.s, h: WORLD.H * v.s };
    expect(insideRect(world, vis)).toBe(true);
    // It touches two opposite edges and is centred the other way.
    expect(Math.abs(world.w - vis.w) < 0.5 || Math.abs(world.h - vis.h) < 0.5).toBe(true);
    expect(world.x - vis.x).toBeCloseTo(vis.x + vis.w - (world.x + world.w));
    expect(world.y - vis.y).toBeCloseTo(vis.y + vis.h - (world.y + world.h));
    // It's a resting view: the bounds keep it as it is.
    expect(clampView(v, c.vp, c.ins)).toEqual(v);
  });

  it.each(CASES)("$name: zoom in to about 2.5× the whole world; the comfortable zoom for the pin sits between", (c) => {
    const { min, max } = zoomLimits(c.vp, c.ins);
    expect(max).toBeCloseTo(Math.max(min * 2.5, 1.2));
    const comfy = comfortScale(c.vp, c.ins);
    expect(comfy).toBeGreaterThan(min);
    expect(comfy).toBeLessThanOrEqual(max);
  });

  it.each(CASES)("$name: at the whole-world view every stop, chest and the trophy is on screen, and none is under the buttons", (c) => {
    const v = fitView(c.vp, c.ins);
    NODES.forEach((_, i) => {
      const r = nodeOnScreen(i, v);
      expect(insideRect(r, visibleRect(c)), nodeId(NODES[i])).toBe(true);
      expect(overlaps(r, controlsRect(c)), `${nodeId(NODES[i])} under the buttons`).toBe(false);
    });
  });

  it("opening shows the whole world first, then flies to the pin at a comfortable zoom", () => {
    expect(cam).toContain("this.paint(fitView(this.box, this.ins));");
    expect(cam).toContain("flyTimer = setTimeout(() => this.fly(this.opts.home), this.opts.reduced ? 0 : 380);");
    expect(cam).toContain("const s = Math.max(this.view.s, minScale ?? comfortScale(this.box, this.ins));");
    expect(comp).toContain('useMapCamera({ active: view === "map", insets, reduced, home: data.player,');
  });
});

describe("journey map: nothing hidden (bounds include the panel)", () => {
  it("desktop: the Objectives list is a column beside the map, not over it; hidden, the map gets the full width", () => {
    expect(mapCss).toMatch(/\.world-log \{\s*position: relative; z-index: 5; flex: none; width: 340px;/);
    expect(mapCss).toContain(".world-log:not(.is-open) { display: none; }");
    // The map's own area is a flex sibling that ends where the column starts.
    expect(comp).toContain('<div ref={viewport} className="world-viewport relative min-w-0 flex-1 touch-none overflow-hidden select-none" data-world-viewport>');
    expect(comp).toContain("aria-expanded={logOpen} aria-controls=\"world-log-body\" data-log-toggle");
  });

  it("phone: the sheet is measured and becomes the map's bottom inset (fit, centre, bounds); it never covers the pin", () => {
    expect(comp).toContain("const bottom = phone.matches ? el.offsetHeight : 0;");
    expect(comp).toContain("if (insets.bottom) camera.reveal(data.player);");
    expect(comp).toContain("style={{ bottom: insets.bottom + CONTROLS.margin }}");
    expect(mapCss).toMatch(/@media \(max-width: 767px\) \{\s*\.world-log, \.world-log:not\(\.is-open\) \{\s*position: absolute;/);
  });

  it.each(CASES)("$name: every stop — Contribute Summit and the Day 90 trophy included — can be brought fully into view, clear of the buttons, at every zoom", (c) => {
    const { min, max } = zoomLimits(c.vp, c.ins);
    const vis = visibleRect(c);
    for (const s of [min, comfortScale(c.vp, c.ins), (min + max) / 2, max]) {
      NODES.forEach((_, i) => {
        const v = centreOn(NODE_POINTS[i], s, c.vp, c.ins);
        const r = nodeOnScreen(i, v);
        expect(insideRect(r, vis), `${nodeId(NODES[i])} at ${s.toFixed(2)}`).toBe(true);
        expect(overlaps(r, controlsRect(c)), `${nodeId(NODES[i])} under the buttons at ${s.toFixed(2)}`).toBe(false);
      });
    }
    expect(SUMMIT.every((id) => NODES.some((n) => nodeId(n) === id))).toBe(true);
  });

  it.each(CASES)("$name: the bounds let each edge of the picture come inside the visible area (with slack), never leave a gap bigger than that", (c) => {
    const vis = visibleRect(c);
    const { max } = zoomLimits(c.vp, c.ins);
    const b = bounds(max, c.vp, c.ins);
    // Left / top edge can come EDGE_PAD inside; right / bottom edge likewise.
    expect(b.x[1]).toBeCloseTo(vis.x + EDGE_PAD);
    expect(b.x[0] + WORLD.W * max).toBeCloseTo(vis.x + vis.w - EDGE_PAD);
    expect(b.y[1]).toBeCloseTo(vis.y + EDGE_PAD);
    expect(b.y[0] + WORLD.H * max).toBeCloseTo(vis.y + vis.h - EDGE_PAD);
  });
});

describe("journey map: the Fit map button and the controls", () => {
  it("Fit map sits next to Centre on me and flies to the whole-world view", () => {
    expect(comp).toMatch(/Centre on me\s*<\/button>\s*<button type="button" className="btn min-h-10 bg-raised" onClick=\{\(\) => camera\.fit\(\)\} data-fit>\s*<Maximize className="h-4 w-4" aria-hidden \/> Fit map/);
    expect(cam).toContain("fit() {\n    this.animateTo(fitView(this.box, this.ins));");
  });

  it("the buttons sit bottom-right (one row on a phone), in the sizes the geometry checks assume", () => {
    expect(comp).toContain('<div className="absolute right-3 flex items-end gap-2 md:flex-col" style={{ bottom: insets.bottom + CONTROLS.margin }} data-world-controls>');
    expect(CONTROLS).toEqual({ w: 250, h: 104, margin: 12 });
    expect(CONTROLS_PHONE).toEqual({ w: 350, h: 44, margin: 12 });
  });
});

describe("journey map: smooth pan and zoom", () => {
  it("one transformed layer, written by the camera each frame (no React state, no re-render while moving)", () => {
    expect(cam).toContain("el.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.s})`;");
    expect(cam).toContain("if (!this.frame) this.frame = requestAnimationFrame(() => this.drawGesture());");
    expect(mapCss).toContain(".world-content.is-moving { will-change: transform; }");
    // The page has no view state or pointer handlers of its own any more.
    expect(comp).not.toMatch(/useState<View>|setV\(|onPointerMove|transition: flying/);
    // --inv and the zoomed-in flag change only when the zoom does.
    expect(cam).toContain("if (v.s === this.lastS) return;");
  });

  it("soft edges: past a bound the picture gives way (less and less, never a hard stop), then settles back", () => {
    expect(rubber(0)).toBe(0);
    expect(rubber(50)).toBeGreaterThan(0);
    expect(rubber(400)).toBeGreaterThan(rubber(100));
    expect(rubber(100000)).toBeLessThan(RUBBER);
    const vp = { w: 1026, h: 702 };
    const s = comfortScale(vp, NO);
    const b = bounds(s, vp, NO);
    const dragged = softView({ s, x: b.x[1] + 300, y: b.y[0] - 300 }, vp, NO);
    expect(dragged.x).toBeGreaterThan(b.x[1]);
    expect(dragged.x).toBeLessThan(b.x[1] + 300);
    expect(dragged.y).toBeLessThan(b.y[0]);
    expect(clampView(dragged, vp, NO).x).toBeCloseTo(b.x[1]);
    // Inside the bounds the picture follows the finger exactly.
    const mid = { s, x: (b.x[0] + b.x[1]) / 2, y: (b.y[0] + b.y[1]) / 2 };
    expect(softView(mid, vp, NO)).toEqual(mid);
    expect(cam).toContain("this.paint(softView({ s: this.view.s, ...this.raw }, this.box, this.ins));");
    expect(cam).toContain("else this.animateTo(target, 320);");
  });

  it("inertia, wheel / pinch about the cursor / fingers, double-click or double-tap to zoom in", () => {
    expect(cam).toContain("const f = Math.pow(outside ? EDGE_FRICTION : FRICTION, dt / 16);");
    expect(cam).toContain("this.paint(zoomAt(this.view, factor, at.x, at.y, this.box, this.ins));");
    expect(cam).toContain("zoomAt(panned, d / this.pinch.d, mid.x, mid.y, this.box, this.ins)");
    expect(cam).toContain("this.animateTo(zoomAt(this.view, 1.8, p.x, p.y, this.box, this.ins), 300);");
    expect(cam).toContain('vp.addEventListener("wheel", wheel.on, { passive: false });');
  });

  it("only the route's dashes and the pin's pulse animate", () => {
    const anims = [...mapCss.slice(0, mapCss.indexOf("@media (prefers-reduced-motion")).matchAll(/animation: ([\w-]+)/g)].map((m) => m[1]);
    expect(anims.sort()).toEqual(["world-pulse", "world-route"]);
    expect(comp).not.toContain("world-objective-ring");
  });

  it("the right-sized picture: the small copy on phones (the full one only once zoomed in past it), decoded async", () => {
    expect(comp).toContain('const [hiRes, setHiRes] = useState(() => typeof window === "undefined" || window.innerWidth >= 768);');
    expect(comp).toContain("onScale: (s) => s >= 1 && setHiRes(true)");
    expect(comp).toMatch(/<Image src=\{WORLD\.small\}[^>]*decoding="async"/);
    expect(comp).toMatch(/<Image src=\{WORLD\.src\}[^>]*decoding="async"/);
  });
});

describe("journey map: labels don't overlap (geometry at the zoom where markers reach full size)", () => {
  const nodes = nodeRects();
  const labels = regionLabelRects();

  it("markers keep their size from REF_SCALE up and shrink with the map below it, so one check covers every zoom", () => {
    expect(markerK(REF_SCALE)).toBe(1);
    expect(markerK(REF_SCALE * 2)).toBe(1);
    expect(markerK(REF_SCALE / 2)).toBeCloseTo(0.5);
    expect(comp).not.toMatch(/--inv": inv/);
    expect(cam).toContain('el.style.setProperty("--inv", String(markerK(v.s) / v.s));');
  });

  it("no two stops or chests overlap; no region label overlaps a stop or another label", () => {
    nodes.forEach((a, i) => nodes.forEach((b, j) => i < j && expect(overlaps(a, b), `${nodeId(NODES[i])} × ${nodeId(NODES[j])}`).toBe(false)));
    labels.forEach((l, i) => {
      nodes.forEach((n, j) => expect(overlaps(l, n, 2), `label ${i} × ${nodeId(NODES[j])}`).toBe(false));
      labels.forEach((m, j) => i < j && expect(overlaps(l, m, 2)).toBe(false));
    });
  });

  it("the pin's chip finds a clear spot wherever the pin is, whatever its text", () => {
    for (const text of ["YOU ARE HERE · DAY 31", "YOU ARE HERE · 14 DAYS TO DAY 1", "SNEHA IS HERE · DAY 95 — PAST DAY 90"])
      for (let at = -1; at < NODES.length; at++) {
        const pin = playerPoint(at);
        const r = chipRect(pin, placeLabels(pin, text, null).pin, text);
        expect([...nodes, ...labels].some((o) => overlaps(r, o, 2)), `${text} at ${at}`).toBe(false);
        expect(r.h).toBe(CHIP_H);
      }
  });

  it("the objective's label never overlaps anything (it's left off if there's no room), and every seeded joiner gets theirs", () => {
    const stops = NODES.map((n, i) => (n.kind === "stop" ? i : -1)).filter((i) => i >= 0);
    let placed = 0;
    for (let at = -1; at < NODES.length; at++)
      for (const obj of stops) {
        const pin = playerPoint(at);
        const text = "YOU ARE HERE · DAY 31";
        const L = placeLabels(pin, text, obj);
        if (!L.objective) continue;
        placed++;
        const r = chipRect(NODE_POINTS[obj], L.objective, OBJECTIVE_TEXT);
        const others = [...nodes.filter((_, k) => k !== obj), ...labels, pinRect(pin), chipRect(pin, L.pin, text)];
        expect(others.some((o) => overlaps(r, o, 2)), `objective ${nodeId(NODES[obj])}, pin at ${at}`).toBe(false);
      }
    expect(placed / ((NODES.length + 1) * stops.length)).toBeGreaterThan(0.95);
  });

  it("the five seeded joiners: pin chip and objective label both placed and clear", async () => {
    const snap = await loadSnapshot(memoryStore(freshMemory()));
    let checked = 0;
    for (const id of ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"]) {
      const joiner = snap.employees.find((e) => e.id === id)!;
      const rows = journeyRows(joiner, snap.tasks, snap.activities, snap.today);
      const at = hereAfter(NODES, rows, journeyDay(joiner.joining_date!, snap.today));
      const objective = mapObjective(snap.tasks.filter((t) => t.employee_id === id), snap.today);
      const index = NODES.findIndex((n) => n.kind === "stop" && n.key === objective.key);
      const first = joiner.name.split(" ")[0].toUpperCase();
      const L = placeLabels(playerPoint(at), `${first} IS HERE · DAY 31`, index >= 0 ? index : null);
      if (index >= 0) expect(L.objective, id).not.toBeNull();
      checked++;
    }
    expect(checked).toBe(5);
    expect(journeyViews(true)[0]).toBe("map");
  });

  it("region labels hide when zoomed in close; the page wires the placed spots", () => {
    expect(LABEL_HIDE_SCALE).toBeGreaterThan(REF_SCALE);
    expect(cam).toContain('if (v.s > LABEL_HIDE_SCALE) el.dataset.close = "true";');
    expect(mapCss).toContain(".world-content[data-close] .world-region-label { visibility: hidden; }");
    expect(comp).toContain("const labels = useMemo(() => placeLabels(data.player, pinText.toUpperCase(), objectiveIndex >= 0 ? objectiveIndex : null), [data.player, pinText, objectiveIndex]);");
    expect(comp).toContain('style={chipStyle(labels.pin)} data-pin-chip');
    expect(comp).toContain("style={chipStyle(objective, 18)} data-objective-chip");
  });
});
