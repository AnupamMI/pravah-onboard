"use client";
// The full journey map's camera: one transformed layer (translate3d + scale), moved by native pointer events painted
// in requestAnimationFrame. The view lives in this engine, not in React state, so dragging, pinching and zooming never
// re-render React or touch layout: each frame writes one transform (and, only when the zoom changes, the markers'
// --inv and the "zoomed in close" flag). Drag has soft edges (rubber band) and gentle inertia; wheel / trackpad pinch /
// two-finger pinch zoom about the cursor / fingers; double-click or double-tap zooms in; flights (opening, Centre on
// me, Fit map, objectives) ease over ~0.6 s. The maths is in src/lib/worldMap.ts.
import { useEffect, useRef, useState } from "react";
import type { Pt } from "@/lib/journeyMap";
import { clampView, comfortScale, fitView, inView, LABEL_HIDE_SCALE, markerK, NO_INSETS, softView, zoomAt, type Box, type Insets, type View } from "@/lib/worldMap";

type Options = { reduced: boolean; home: Pt; onScale?: (s: number) => void };

/** Inertia friction per 16 ms, and the much stronger friction once past an edge. */
const FRICTION = 0.94;
const EDGE_FRICTION = 0.6;
const FLY_MS = 620;
const ease = (k: number) => 1 - Math.pow(1 - k, 3);
const same = (a: View, b: View) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.s - b.s) < 1e-4;

export class MapCamera {
  view: View = { x: 0, y: 0, s: 1 };
  private box: Box = { w: 0, h: 0 };
  private ins: Insets = NO_INSETS;
  private opts: Options = { reduced: false, home: { x: 0, y: 0 } };
  private layer: HTMLElement | null = null;
  private vp: HTMLElement | null = null;
  private raf = 0;
  private lastS = 0;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private cleanup: (() => void)[] = [];
  // gesture state
  private pointers = new Map<number, Pt>();
  private raw = { x: 0, y: 0 };
  private last: Pt | null = null;
  private pinch: { d: number; mid: Pt } | null = null;
  private samples: { t: number; x: number; y: number }[] = [];
  private frame = 0;
  private down = { t: 0, x: 0, y: 0, moved: false };
  private tap = { t: 0, x: 0, y: 0 };

  setOptions(o: Options) {
    this.opts = o;
  }
  setInsets(i: Insets) {
    this.ins = i;
    if (this.box.w) this.paint(clampView(this.view, this.box, i));
  }

  // ------------------------------------------------------------ attach / detach
  attach(layer: HTMLElement, vp: HTMLElement) {
    this.layer = layer;
    this.vp = vp;
    this.lastS = 0;
    let opened = false;
    let flyTimer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      this.box = { w: vp.clientWidth, h: vp.clientHeight };
      if (!this.box.w) return;
      if (!opened) {
        // Opening: the whole world first, then a smooth flight to the pin.
        opened = true;
        this.paint(fitView(this.box, this.ins));
        flyTimer = setTimeout(() => this.fly(this.opts.home), this.opts.reduced ? 0 : 380);
      } else this.paint(clampView(this.view, this.box, this.ins));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);

    const down = (e: PointerEvent) => this.onDown(e);
    const move = (e: PointerEvent) => this.onMove(e);
    const up = (e: PointerEvent) => this.onUp(e);
    const wheel = this.wheelHandler();
    vp.addEventListener("pointerdown", down);
    vp.addEventListener("pointermove", move);
    vp.addEventListener("pointerup", up);
    vp.addEventListener("pointercancel", up);
    vp.addEventListener("wheel", wheel.on, { passive: false });
    this.cleanup = [
      () => ro.disconnect(),
      () => clearTimeout(flyTimer),
      () => vp.removeEventListener("pointerdown", down),
      () => vp.removeEventListener("pointermove", move),
      () => vp.removeEventListener("pointerup", up),
      () => vp.removeEventListener("pointercancel", up),
      () => vp.removeEventListener("wheel", wheel.on),
      wheel.off,
    ];
  }
  detach() {
    this.stop();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.settleTimer);
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.pointers.clear();
    this.layer = this.vp = null;
  }

  // ------------------------------------------------------------ painting
  private paint(v: View) {
    this.view = v;
    const el = this.layer;
    if (!el) return;
    el.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.s})`;
    if (v.s === this.lastS) return;
    this.lastS = v.s;
    el.style.setProperty("--inv", String(markerK(v.s) / v.s));
    el.dataset.scale = v.s.toFixed(3);
    if (v.s > LABEL_HIDE_SCALE) el.dataset.close = "true";
    else delete el.dataset.close;
    this.opts.onScale?.(v.s);
  }
  /** will-change only while moving, so the layer is redrawn sharp at its new zoom once it stops. */
  private moving(on: boolean) {
    clearTimeout(this.settleTimer);
    const el = this.layer;
    if (!el) return;
    if (on) el.classList.add("is-moving");
    else this.settleTimer = setTimeout(() => el.classList.remove("is-moving"), 140);
  }
  private stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  /** Run `step` once a frame until it returns false. */
  private run(step: (now: number) => boolean) {
    this.stop();
    this.moving(true);
    const tick = (now: number) => {
      if (step(now)) this.raf = requestAnimationFrame(tick);
      else {
        this.raf = 0;
        this.moving(false);
      }
    };
    this.raf = requestAnimationFrame(tick);
  }
  private centre(): Pt {
    const i = this.ins;
    return { x: i.left + (this.box.w - i.left - i.right) / 2, y: i.top + (this.box.h - i.top - i.bottom) / 2 };
  }

  // ------------------------------------------------------------ flights
  /** Ease to a view (kept inside the bounds): the point at the centre glides while the zoom changes evenly. */
  animateTo(target: View, ms = FLY_MS) {
    const to = clampView(target, this.box, this.ins);
    const from = this.view;
    if (this.opts.reduced || same(from, to)) {
      this.stop();
      this.paint(to);
      return;
    }
    const { x: cx, y: cy } = this.centre();
    const c0 = { x: (cx - from.x) / from.s, y: (cy - from.y) / from.s };
    const c1 = { x: (cx - to.x) / to.s, y: (cy - to.y) / to.s };
    const t0 = performance.now();
    this.run((now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = ease(k);
      const s = from.s * Math.pow(to.s / from.s, e);
      const c = { x: c0.x + (c1.x - c0.x) * e, y: c0.y + (c1.y - c0.y) * e };
      this.paint(k < 1 ? { s, x: cx - c.x * s, y: cy - c.y * s } : to);
      return k < 1;
    });
  }
  /** Centre a picture point at a comfortable zoom (or the current one, if closer). */
  fly(p: Pt, minScale?: number) {
    const s = Math.max(this.view.s, minScale ?? comfortScale(this.box, this.ins));
    const c = this.centre();
    this.animateTo({ s, x: c.x - p.x * s, y: c.y - p.y * s });
  }
  fit() {
    this.animateTo(fitView(this.box, this.ins));
  }
  zoomBy(f: number) {
    const c = this.centre();
    this.animateTo(zoomAt(this.view, f, c.x, c.y, this.box, this.ins), 280);
  }
  /** Fly to `p` only if it's off screen (keyboard focus moving, the phone's sheet growing). */
  reveal(p: Pt) {
    if (this.box.w && !inView(p, this.view, this.box, this.ins, 56)) this.fly(p, this.view.s);
  }

  // ------------------------------------------------------------ wheel and trackpad pinch (native: it must stop the page scrolling)
  private wheelHandler() {
    let factor = 1;
    let at = { x: 0, y: 0 };
    let frame = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const on = (e: WheelEvent) => {
      e.preventDefault();
      this.stop();
      const p = this.local(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      factor *= Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015));
      at = p;
      this.moving(true);
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          this.paint(zoomAt(this.view, factor, at.x, at.y, this.box, this.ins));
          factor = 1;
        });
      clearTimeout(idle);
      idle = setTimeout(() => this.moving(false), 120);
    };
    return {
      on,
      off: () => {
        cancelAnimationFrame(frame);
        clearTimeout(idle);
      },
    };
  }

  // ------------------------------------------------------------ drag, pinch, inertia, double-tap
  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.vp!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private onDown(e: PointerEvent) {
    if ((e.target as HTMLElement).closest("button, a")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.vp?.setPointerCapture(e.pointerId);
    this.stop();
    this.moving(true);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    this.raw = { x: this.view.x, y: this.view.y };
    this.samples = [{ t: performance.now(), ...p }];
    if (this.pointers.size === 1) {
      this.last = p;
      this.pinch = null;
      this.down = { t: performance.now(), x: p.x, y: p.y, moved: false };
    } else {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      this.last = null;
      this.down.moved = true;
    }
  }
  private onMove(e: PointerEvent) {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    if (Math.hypot(p.x - this.down.x, p.y - this.down.y) > 6) this.down.moved = true;
    this.samples.push({ t: performance.now(), ...p });
    if (this.samples.length > 6) this.samples.shift();
    if (!this.frame) this.frame = requestAnimationFrame(() => this.drawGesture());
  }
  /** Paint the latest pointer positions (at most once a frame). */
  private drawGesture() {
    this.frame = 0;
    const ps = [...this.pointers.values()];
    if (ps.length === 1 && this.last) {
      const p = ps[0];
      this.raw = { x: this.raw.x + p.x - this.last.x, y: this.raw.y + p.y - this.last.y };
      this.last = p;
      this.paint(softView({ s: this.view.s, ...this.raw }, this.box, this.ins));
    } else if (ps.length >= 2 && this.pinch) {
      const [a, b] = ps;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const panned = { ...this.view, x: this.view.x + mid.x - this.pinch.mid.x, y: this.view.y + mid.y - this.pinch.mid.y };
      const v = this.pinch.d > 0 ? zoomAt(panned, d / this.pinch.d, mid.x, mid.y, this.box, this.ins) : clampView(panned, this.box, this.ins);
      this.pinch = { d, mid };
      this.raw = { x: v.x, y: v.y };
      this.paint(v);
    }
  }
  private onUp(e: PointerEvent) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 1) {
      // A pinch became a drag: carry on from where the view is.
      this.last = [...this.pointers.values()][0];
      this.pinch = null;
      this.raw = { x: this.view.x, y: this.view.y };
      this.samples = [];
      return;
    }
    if (this.pointers.size) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const now = performance.now();
    if (!this.down.moved && now - this.down.t < 300 && e.type === "pointerup") {
      // A tap. Two quick taps in the same place zoom in there.
      const p = { x: this.down.x, y: this.down.y };
      if (now - this.tap.t < 320 && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) < 30) {
        this.tap = { t: 0, x: 0, y: 0 };
        this.animateTo(zoomAt(this.view, 1.8, p.x, p.y, this.box, this.ins), 300);
        return;
      }
      this.tap = { t: now, ...p };
      this.moving(false);
      return;
    }
    this.release();
  }
  /** Let go: glide on with the finger's speed, slowing down (fast past an edge), then settle inside the bounds. */
  private release() {
    const now = performance.now();
    const recent = this.samples.filter((q) => now - q.t < 90);
    let vx = 0;
    let vy = 0;
    if (recent.length >= 2 && !this.opts.reduced) {
      const a = recent[0];
      const b = recent[recent.length - 1];
      const dt = Math.max(8, b.t - a.t);
      vx = (b.x - a.x) / dt;
      vy = (b.y - a.y) / dt;
    }
    const settle = () => {
      const target = clampView(this.view, this.box, this.ins);
      if (same(target, this.view)) this.moving(false);
      else this.animateTo(target, 320);
    };
    if (Math.hypot(vx, vy) < 0.12) return settle();
    let prev = now;
    this.run((t) => {
      const dt = Math.min(48, t - prev);
      prev = t;
      this.raw = { x: this.raw.x + vx * dt, y: this.raw.y + vy * dt };
      const shown = softView({ s: this.view.s, ...this.raw }, this.box, this.ins);
      const outside = !same(shown, clampView(shown, this.box, this.ins));
      const f = Math.pow(outside ? EDGE_FRICTION : FRICTION, dt / 16);
      vx *= f;
      vy *= f;
      this.paint(shown);
      if (Math.hypot(vx, vy) > 0.02) return true;
      queueMicrotask(settle);
      return false;
    });
  }
}

/** The camera for one open map. `active` is whether the map (not the table) is showing. */
export function useMapCamera({ active, insets, reduced, home, onScale }: { active: boolean; insets: Insets } & Options) {
  const [camera] = useState(() => new MapCamera());
  const layer = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    camera.setOptions({ reduced, home, onScale });
  });
  useEffect(() => {
    camera.setInsets(insets);
  }, [camera, insets]);
  useEffect(() => {
    if (!active || !layer.current || !viewport.current) return;
    camera.attach(layer.current, viewport.current);
    return () => camera.detach();
  }, [camera, active]);
  return { camera, layer, viewport };
}
