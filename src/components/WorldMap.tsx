"use client";
// The game-style journey map. On Home › Your first 90 days: a mini-map card (a crop of the world around the joiner,
// their pin, the next waypoint, a progress ring). Click it or press M: the full map opens over the page — the world
// picture, the four regions, a road through the 22 stops, the joiner's pin, a dashed route to the next objective (the
// same pick as Home), fog over the regions not reached yet, the four mystery chests, pan / zoom, "Centre on me" and an
// Objectives list that flies the map to a stop. Map | Table: the table is the accessible alternative.
// Everything is drawn from the joiner's own tasks (rules in src/lib/journeyMap.ts and src/lib/worldMap.ts; coordinates
// in one config there). No points, scores or leaderboards.
import { ArrowUp, BadgeCheck, ChevronDown, Crosshair, Flag, Map as MapIcon, Minus, Plus, Table2, Trophy, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDate, journeyDay } from "@/lib/dates";
import { trapFocus } from "@/lib/focusTrap";
import { isOverdue } from "@/lib/rules";
import { boxState, hereAfter, STOP_LABEL, stopState, type MapBox, type StopState } from "@/lib/journeyMap";
import { journeyRows, youAreHere } from "@/lib/journeyView";
import type { Employee, Snapshot } from "@/lib/types";
import { joinerSummary } from "@/lib/views";
import {
  centreOn,
  CHEST_IMG,
  clampView,
  foggedRegions,
  insideBox,
  edgePoint,
  isMapKey,
  isTypingTarget,
  mapObjective,
  miniCrop,
  NODE_POINTS,
  NODES,
  PIN_IMG,
  playerPoint,
  playerRegion,
  questLog,
  REGIONS,
  ROAD,
  roadPath,
  routePoints,
  stepNode,
  WORLD,
  zoomAt,
  zoomLimits,
  type Box,
  type Quest,
  type View,
} from "@/lib/worldMap";
import { JourneyTable } from "./FirstNinetyDays";
import { BoxDetails, STOP_STYLE, StopDetails, useReducedMotion } from "./JourneyMap";
import { TaskRow } from "./TaskList";
import { Pop } from "./Tip";
import { Modal } from "./ui";

type Props = { snap: Snapshot; joiner: Employee; viewer: Employee; onOpenDoc?: (id: string) => void };

/** Everything both the card and the full map show, from the joiner's own tasks. */
function useMapData(snap: Snapshot, joiner: Employee) {
  return useMemo(() => {
    const rows = journeyRows(joiner, snap.tasks, snap.activities, snap.today);
    const day = joiner.joining_date ? journeyDay(joiner.joining_date, snap.today) : -Infinity;
    const at = hereAfter(NODES, rows, day);
    const tasks = snap.tasks.filter((t) => t.employee_id === joiner.id);
    const objective = mapObjective(tasks, snap.today);
    const player = playerPoint(at);
    return {
      rows,
      at,
      here: youAreHere(joiner, snap.today),
      region: REGIONS.find((r) => r.id === playerRegion(at))!,
      fogged: foggedRegions(at),
      objective,
      player,
      route: routePoints(at, objective.index),
      quests: questLog(rows, snap.today),
      progress: joinerSummary(snap, joiner).progress,
      /** Overdue tasks with no stop on the map (such as a department training): counted, so the list adds up. */
      offMapOverdue: tasks.filter((t) => isOverdue(t, snap.today)).length - questLog(rows, snap.today).overdue.length,
    };
  }, [snap, joiner]);
}
type MapData = ReturnType<typeof useMapData>;

// ------------------------------------------------------------------ the card on Home
export function MiniMap({ snap, joiner, viewer, onOpenDoc }: Props) {
  const data = useMapData(snap, joiner);
  const [open, setOpen] = useState<null | "map" | "table">(null);
  const card = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const show = (as: "map" | "table") => {
    opener.current = document.activeElement as HTMLElement | null;
    setOpen(as);
  };
  const close = useCallback(() => {
    setOpen(null);
    // Back to whatever opened it (the card, the button, or the card when M was pressed elsewhere).
    requestAnimationFrame(() => (opener.current && opener.current !== document.body ? opener.current : card.current)?.focus({ preventScroll: true }));
  }, []);

  // M opens and closes the map: while the card is on screen (Home) or the map is open; never while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isMapKey(e) || e.repeat || isTypingTarget(document.activeElement as HTMLElement | null)) return;
      if (open) {
        if (document.querySelector('.pop-content[data-state="open"]')) return;
        e.preventDefault();
        close();
      } else if (card.current?.offsetParent) {
        e.preventDefault();
        show("map");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const crop = miniCrop(data.player);
  const pin = crop.at(data.player);
  const target = data.objective.index >= 0 ? crop.at(NODE_POINTS[data.objective.index]) : null;
  const pick = data.objective.pick;
  // The joiner sees "you"; their manager and HR see the joiner's name (view-only).
  const self = viewer.id === joiner.id;
  const first = joiner.name.split(" ")[0];
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center" data-minimap>
      {/* The picture, the waypoint and the ring are decoration behind the button; the button's only text is its hint,
          so what it says and what it's called match (voice control). */}
      <div className="minimap-card relative h-[200px] w-full shrink-0 overflow-hidden rounded-[16px] border-2 border-edge bg-surface-2 sm:w-[320px]" style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}>
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <Image src={WORLD.small} alt="" width={836} height={471} unoptimized priority={false} className="absolute max-w-none select-none" style={{ left: crop.left, top: crop.top, width: 836, height: 471 }} draggable={false} />
          {target && <MiniTarget target={target} from={pin} />}
          <Image src={PIN_IMG} alt="" width={119} height={128} unoptimized className="absolute h-auto w-[46px] -translate-x-1/2 -translate-y-[88%]" style={{ left: pin.x, top: pin.y }} data-mini-pin />
          <ProgressRing pct={data.progress} />
        </div>
        <button
          ref={card}
          type="button"
          onClick={() => show("map")}
          className="absolute inset-0 flex items-end p-2 text-left focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-accent"
          aria-label={`Press M or click to open map — ${self ? "your" : `${first}'s`} journey map. ${self ? "You're" : `${first} is`} in ${data.region.label}${data.here ? `, ${data.here.label}` : ""}, ${data.progress}% done.`}
          aria-keyshortcuts="M"
          aria-haspopup="dialog"
          data-minimap-card
        >
          <span className="rounded-[8px] border-2 border-edge bg-raised px-2 py-0.5 text-[12px] font-semibold">
            Press <kbd className="font-mono">M</kbd> or click to open map
          </span>
        </button>
      </div>
      <div className="min-w-0 space-y-2">
        <p className="label">{self ? "Your" : `${first}'s`} journey map{self ? "" : " · view only"}</p>
        <p className="text-[16px]">
          {self ? "You're" : `${first} is`} in <span className="font-semibold">{data.region.label}</span>
          {data.here ? ` · ${data.here.label}` : ""}
        </p>
        {pick && (
          <p className="text-fg-2">
            Next waypoint: <span className="font-semibold text-fg">{pick.task.title}</span>
            {pick.kind === "overdue" && <span className="chip ml-1.5 bg-bad-soft text-bad">Overdue</span>}
            {data.objective.index < 0 && <span className="meta block">This one isn&apos;t a stop on the map.</span>}
          </p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className="btn btn-primary min-h-10" onClick={() => show("map")}>
            <MapIcon className="h-4 w-4" aria-hidden /> Open map
          </button>
          <button type="button" className="btn min-h-10" onClick={() => show("table")}>
            <Table2 className="h-4 w-4" aria-hidden /> Table view
          </button>
        </div>
      </div>
      {open && <WorldMapOverlay data={data} snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} initial={open} onClose={close} />}
    </div>
  );
}

/** The next waypoint on the mini-map; when it's outside the crop, a pointer at the edge shows which way it is. */
function MiniTarget({ target, from }: { target: { x: number; y: number }; from: { x: number; y: number } }) {
  if (insideBox(target))
    return (
      <span className="absolute grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-edge bg-raised" style={{ left: target.x, top: target.y }} data-mini-target="in">
        <Flag className="h-4 w-4 text-bad" aria-hidden />
      </span>
    );
  const e = edgePoint(from, target);
  return (
    <span className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border-2 border-edge bg-raised py-0.5 pr-2 pl-1 text-[11px] font-bold" style={{ left: e.x, top: e.y }} data-mini-target="edge">
      <ArrowUp className="h-3.5 w-3.5" style={{ transform: `rotate(${e.angle + 90}deg)` }} aria-hidden />
      Next
    </span>
  );
}

function ProgressRing({ pct }: { pct: number }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  return (
    <span className="absolute top-2 right-2 grid h-12 w-12 place-items-center rounded-full border-2 border-edge bg-raised" data-mini-ring>
      <svg viewBox="0 0 40 40" className="absolute inset-0 m-auto h-10 w-10 -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--line)" strokeWidth="4" />
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--accent)" strokeWidth="4" strokeDasharray={`${(c * Math.min(100, Math.max(0, pct))) / 100} ${c}`} strokeLinecap="round" />
      </svg>
      <span className="relative text-[11px] font-bold">{pct}%</span>
    </span>
  );
}

// ------------------------------------------------------------------ the full map
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function WorldMapOverlay({ data, snap, joiner, viewer, onOpenDoc, initial, onClose }: { data: MapData } & Props & { initial: "map" | "table"; onClose: () => void }) {
  const self = viewer.id === joiner.id;
  const hereLabel = self ? "You are here" : `${joiner.name.split(" ")[0]} is here`;
  const reduced = useReducedMotion();
  const [view, setView] = useState<"map" | "table">(initial);
  const [logOpen, setLogOpen] = useState(() => typeof window === "undefined" || window.matchMedia("(min-width: 768px)").matches);
  const [taskId, setTaskId] = useState<string | null>(null);
  const task = taskId ? snap.tasks.find((t) => t.id === taskId) : undefined;
  const root = useRef<HTMLDivElement>(null);
  const vpEl = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<Box>({ w: 0, h: 0 });
  const [v, setV] = useState<View>({ x: 0, y: 0, s: 1 });
  const [flying, setFlying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const titleId = "world-map-title";
  const objectiveKey = data.objective.key;

  // Measure the viewport; start centred on the pin, a little zoomed in.
  useIsoLayoutEffect(() => {
    const el = vpEl.current;
    if (!el) return;
    let first = true;
    const measure = () => {
      const box = { w: el.clientWidth, h: el.clientHeight };
      setVp(box);
      if (first && box.w > 0) {
        first = false;
        const { min } = zoomLimits(box);
        setV(centreOn(data.player, min * 1.08, box));
      } else setV((cur) => clampView(cur, box));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  // Esc closes (unless a popover or the task is open: they close first); Tab stays inside; the page doesn't scroll.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      const inLayer = document.querySelector('.pop-content[data-state="open"]') || taskId;
      if (e.key === "Escape") {
        if (inLayer) return;
        e.preventDefault();
        // Only the map closes (not the manager's or HR's "First 90 days" window it was opened from).
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab" || inLayer || !root.current) return;
      const els = [...root.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]')].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!els.length) return;
      const next = trapFocus(els.indexOf(document.activeElement as HTMLElement), els.length, e.shiftKey);
      if (next === null) return;
      e.preventDefault();
      els[next].focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, taskId]);

  // Opening: focus the stop the joiner is on, so the arrow keys work straight away.
  useEffect(() => {
    const t = setTimeout(() => {
      const el = root.current?.querySelector<HTMLElement>(`[data-map-i="${Math.max(0, data.at)}"]`) ?? root.current?.querySelector<HTMLElement>("[data-world-close]");
      el?.focus({ preventScroll: true });
    }, 30);
    return () => clearTimeout(t);
  }, [data.at, view]);

  // Wheel zoom (a native listener: it has to be able to stop the page from scrolling).
  useEffect(() => {
    const el = vpEl.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setV((cur) => zoomAt(cur, Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top, { w: r.width, h: r.height }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view]);

  // Drag to pan, two fingers to pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setFlying(false);
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const r = vpEl.current!.getBoundingClientRect();
    const box = { w: r.width, h: r.height };
    if (ps.size === 1) {
      setV((cur) => clampView({ ...cur, x: cur.x + e.clientX - prev.x, y: cur.y + e.clientY - prev.y }, box));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (d0 > 0) setV((cur) => zoomAt(cur, d1 / d0, (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top, box));
    }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) setDragging(false);
  };

  const fly = (p: { x: number; y: number }, focusIndex?: number) => {
    setFlying(!reduced);
    setV((cur) => centreOn(p, Math.max(cur.s, zoomLimits(vp).min * 1.4), vp));
    setTimeout(
      () => {
        setFlying(false);
        if (focusIndex !== undefined) root.current?.querySelector<HTMLElement>(`[data-map-i="${focusIndex}"]`)?.focus({ preventScroll: true });
      },
      reduced ? 0 : 480,
    );
  };
  const zoomBy = (f: number) => {
    setFlying(!reduced);
    setV((cur) => zoomAt(cur, f, vp.w / 2, vp.h / 2, vp));
    setTimeout(() => setFlying(false), reduced ? 0 : 300);
  };

  // Arrow keys walk the road; the map follows the focused stop when it's near an edge.
  const onNodeKey = (i: number) => (e: React.KeyboardEvent) => {
    if (e.key === "+" || e.key === "=") return zoomBy(1.25);
    if (e.key === "-") return zoomBy(0.8);
    const n = stepNode(i, e.key);
    if (n === null) return;
    e.preventDefault();
    const p = NODE_POINTS[n];
    const sx = p.x * v.s + v.x;
    const sy = p.y * v.s + v.y;
    if (sx < 60 || sy < 60 || sx > vp.w - 60 || sy > vp.h - 60) fly(p, n);
    else root.current?.querySelector<HTMLElement>(`[data-map-i="${n}"]`)?.focus({ preventScroll: true });
  };

  const inv = 1 / v.s;
  const overdue = data.quests.overdue.length;
  return createPortal(
    <div ref={root} className="world-map fixed inset-0 z-[55] flex flex-col bg-bg" role="dialog" aria-modal="true" aria-labelledby={titleId} data-world-map data-view={view}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b-2 border-edge bg-surface px-3 py-2 sm:px-4">
        <h2 id={titleId} className="font-display text-[19px] leading-[26px] font-bold">
          {self ? "Your" : `${joiner.name.split(" ")[0]}'s`} journey map
        </h2>
        {!self && <span className="chip bg-neutral-soft" data-view-only>View only</span>}
        {data.here && <span className="chip hidden bg-accent text-accent-fg sm:inline-flex">{hereLabel} · {data.here.label}</span>}
        <div role="tablist" aria-label="Show the journey as" className="ml-auto inline-flex rounded-[12px] border-2 border-edge bg-surface-2 p-1">
          {(["map", "table"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={view === t}
              onClick={() => setView(t)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                setView(view === "map" ? "table" : "map");
              }}
              tabIndex={view === t ? 0 : -1}
              className={`min-h-9 rounded-[8px] border-2 px-3 text-[14px] font-semibold ${view === t ? "border-edge bg-raised shadow-[2px_2px_0_var(--shadow-ink)]" : "border-transparent text-fg-2 hover:text-fg"}`}
              data-world-tab={t}
            >
              {t === "map" ? "Map" : "Table"}
            </button>
          ))}
        </div>
        <button type="button" className="btn min-h-10 min-w-10 px-2" onClick={onClose} aria-label="Close the map (Esc or M)" data-world-close>
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>

      {view === "table" ? (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6" data-world-table>
          <div className="mx-auto max-w-6xl">
            <JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />
          </div>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <p className="sr-only">
            The map shows your 22 steps along a road through four regions. Use the arrow keys to move between stops, Enter to open one, plus and minus to zoom. The Table tab lists the same steps.
          </p>
          <div
            ref={vpEl}
            className={`relative min-w-0 flex-1 touch-none overflow-hidden select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            data-world-viewport
          >
            <div
              className="world-content absolute top-0 left-0 origin-top-left"
              style={{ width: WORLD.W, height: WORLD.H, transform: `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.s})`, transition: flying ? "transform 460ms cubic-bezier(.23,1,.32,1)" : "none", "--inv": inv } as React.CSSProperties}
              data-scale={v.s.toFixed(3)}
            >
              <Image src={WORLD.src} alt="" width={WORLD.W} height={WORLD.H} unoptimized priority className="pointer-events-none absolute inset-0 max-w-none select-none" draggable={false} />
              {REGIONS.map((r) => (
                <Image key={r.id} src={r.landmark} alt="" width={192} height={192} unoptimized className="pointer-events-none absolute h-auto w-[130px] -translate-x-1/2 -translate-y-1/2 select-none" style={{ left: r.at.x, top: r.at.y }} draggable={false} data-landmark={r.id} />
              ))}
              <svg viewBox={`0 0 ${WORLD.W} ${WORLD.H}`} width={WORLD.W} height={WORLD.H} className="pointer-events-none absolute inset-0" aria-hidden>
                <defs>
                  <filter id="world-fog" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="26" />
                  </filter>
                </defs>
                <path d={ROAD} fill="none" stroke="#efe1c2" strokeOpacity="0.92" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" />
                <path d={ROAD} fill="none" stroke="#7a5a32" strokeWidth="3" strokeDasharray="2 11" strokeLinecap="round" />
                {data.route.length > 1 && (
                  <g data-route>
                    <path d={roadPath(data.route)} fill="none" stroke="var(--accent)" strokeOpacity="0.28" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" />
                    <path d={roadPath(data.route)} className="world-route" fill="none" stroke="var(--accent)" strokeWidth="5" strokeDasharray="14 10" strokeLinecap="round" />
                  </g>
                )}
                <g filter="url(#world-fog)" data-fog>
                  {REGIONS.filter((r) => data.fogged.includes(r.id)).map((r) => (
                    <g key={r.id} data-fog-region={r.id}>
                      {r.fog.map((b, i) => (
                        <circle key={i} cx={b.x} cy={b.y} r={b.r} fill="var(--bg)" fillOpacity="0.8" />
                      ))}
                    </g>
                  ))}
                </g>
              </svg>

              {REGIONS.map((r) => (
                <span key={r.id} className="world-marker pointer-events-none absolute rounded-[8px] border-2 border-edge bg-raised px-2 py-0.5 text-[13px] font-bold whitespace-nowrap" style={{ left: r.labelAt.x, top: r.labelAt.y }} data-region={r.id} data-fogged={data.fogged.includes(r.id) || undefined}>
                  {r.label}
                </span>
              ))}

              {NODES.map((n, i) => {
                const p = NODE_POINTS[i];
                const fogged = data.fogged.includes(n.stage as (typeof REGIONS)[number]["id"]);
                return (
                  <div key={i} className={`world-marker absolute ${fogged ? "opacity-60" : ""}`} style={{ left: p.x, top: p.y }} data-fogged={fogged || undefined}>
                    {n.kind === "stop" ? (
                      <WorldStop i={i} row={data.rows.find((r) => r.key === n.key)!} today={snap.today} self={self} objective={n.key === objectiveKey} onOpenTask={setTaskId} onKey={onNodeKey(i)} />
                    ) : n.kind === "box" ? (
                      <WorldChest i={i} box={n.box} data={data} snap={snap} joiner={joiner} onKey={onNodeKey(i)} />
                    ) : (
                      <button type="button" data-map-i={i} onKeyDown={onNodeKey(i)} className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-raised shadow-[2px_2px_0_var(--shadow-ink)]" aria-label="Day 90: the finish" data-node="finish">
                        <Trophy className="h-5 w-5 text-accent-text" aria-hidden />
                      </button>
                    )}
                  </div>
                );
              })}

              <div className="world-marker world-pin pointer-events-none absolute z-10" style={{ left: data.player.x, top: data.player.y }} data-player>
                <span className="flex flex-col items-center">
                  <span className="chip mb-1 bg-accent whitespace-nowrap text-accent-fg">{hereLabel}{data.here ? ` · ${data.here.label}` : ""}</span>
                  <Image src={PIN_IMG} alt="" width={119} height={128} unoptimized className="h-auto w-[64px]" draggable={false} />
                </span>
              </div>
            </div>

            <div className="absolute bottom-3 left-3 flex flex-col gap-2" data-world-controls>
              <div className="flex gap-2">
                <button type="button" className="btn min-h-10 min-w-10 bg-raised px-2" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
                  <Plus className="h-5 w-5" aria-hidden />
                </button>
                <button type="button" className="btn min-h-10 min-w-10 bg-raised px-2" onClick={() => zoomBy(0.8)} aria-label="Zoom out">
                  <Minus className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <button type="button" className="btn min-h-10 bg-raised" onClick={() => fly(data.player)} data-centre>
                <Crosshair className="h-4 w-4" aria-hidden /> Centre on me
              </button>
            </div>
          </div>

          <QuestLog data={data} open={logOpen} onToggle={() => setLogOpen((o) => !o)} overdue={overdue} onPick={(q) => fly(NODE_POINTS[q.index], q.index)} />
        </div>
      )}

      {task && (
        <Modal title={task.title} onClose={() => setTaskId(null)} layer="z-[58]">
          <ul className="rounded-[12px] border-2 border-edge">
            <TaskRow task={task} snap={snap} me={viewer} onOpenDoc={onOpenDoc} defaultOpen readOnly={!self} />
          </ul>
        </Modal>
      )}
    </div>,
    document.body,
  );
}

function WorldStop({ i, row, today, self, objective, onOpenTask, onKey }: { i: number; row: ReturnType<typeof journeyRows>[number]; today: string; self: boolean; objective: boolean; onOpenTask: (id: string) => void; onKey: (e: React.KeyboardEvent) => void }) {
  const state = stopState(row, today);
  const st = STOP_STYLE[state];
  const Icon = st.icon;
  const due = row.due_date ? formatDate(row.due_date) : null;
  return (
    <Pop
      label={`${row.title}: ${STOP_LABEL[state]}`}
      trigger={
        <button
          type="button"
          data-map-i={i}
          onKeyDown={onKey}
          className={`relative grid h-9 w-9 place-items-center rounded-full border-2 border-edge shadow-[2px_2px_0_var(--shadow-ink)] ${st.cls} ${state === "ahead" ? "opacity-100" : ""}`}
          data-node="stop"
          data-key={row.key}
          data-state={state}
          data-objective={objective || undefined}
          aria-label={`${row.title}: ${STOP_LABEL[state]}${due ? `, due ${due}` : ""}${objective ? ". Your next objective" : ""}`}
        >
          {objective && <span className="world-objective-ring absolute -inset-[7px] rounded-full border-[3px] border-dashed border-accent" aria-hidden />}
          <Icon className="h-4 w-4" aria-hidden />
          {state === "verified" && (
            <span className="absolute -top-1.5 -right-1.5 grid h-4 w-4 place-items-center rounded-full border-[1.5px] border-edge bg-raised">
              <BadgeCheck className="h-3 w-3 text-ok" aria-hidden />
            </span>
          )}
          {objective && <span className="chip absolute -top-8 left-1/2 -translate-x-1/2 bg-raised whitespace-nowrap">Next objective</span>}
        </button>
      }
    >
      <StopDetails row={row} state={state} self={self} onOpenTask={onOpenTask} extra={objective ? <p className="chip bg-accent-soft">Your next objective</p> : undefined} />
    </Pop>
  );
}

function WorldChest({ i, box, data, snap, joiner, onKey }: { i: number; box: MapBox; data: MapData; snap: Snapshot; joiner: Employee; onKey: (e: React.KeyboardEvent) => void }) {
  const { open, missing } = boxState(box, data.rows);
  return (
    <Pop
      label={`Mystery chest, ${box.label}: ${open ? "open" : "locked"}`}
      trigger={
        <button
          type="button"
          data-map-i={i}
          onKeyDown={onKey}
          className="grid h-12 w-14 place-items-center rounded-[10px] focus-visible:outline-3 focus-visible:outline-accent"
          data-node="box"
          data-box={box.id}
          data-open={open ? "true" : "false"}
          aria-label={`Mystery chest, ${box.label}: ${open ? "open — see what's inside" : `locked, ${missing.length} ${missing.length === 1 ? "activity" : "activities"} to go`}`}
        >
          <Image src={open ? CHEST_IMG.open : CHEST_IMG.closed} alt="" width={128} height={open ? 116 : 100} unoptimized className="h-auto w-14 drop-shadow-[2px_2px_0_var(--shadow-ink)]" draggable={false} />
        </button>
      }
    >
      <BoxDetails box={box} open={open} missing={missing} snap={snap} joiner={joiner} />
    </Pop>
  );
}

const DOT: Record<StopState, string> = { overdue: "bg-bad", in_progress: "bg-accent", not_started: "bg-surface", ahead: "bg-surface opacity-60", completed: "bg-ok", verified: "bg-ok" };

function QuestLog({ data, open, onToggle, overdue, onPick }: { data: MapData; open: boolean; onToggle: () => void; overdue: number; onPick: (q: Quest) => void }) {
  const groups: { id: string; title: string; items: Quest[]; tone: string }[] = [
    { id: "overdue", title: "Overdue", items: data.quests.overdue, tone: "text-bad" },
    { id: "week", title: "This week", items: data.quests.week, tone: "" },
    { id: "coming", title: "Coming up", items: data.quests.coming, tone: "text-fg-2" },
  ];
  return (
    <aside className={`world-log ${open ? "is-open" : ""}`} aria-label="Objectives" data-quest-log data-open={open || undefined}>
      <button type="button" className="world-log-head" onClick={onToggle} aria-expanded={open} aria-controls="world-log-body">
        <span className="font-display text-[17px] font-bold">Objectives</span>
        {overdue > 0 && <span className="chip bg-bad-soft text-bad">{overdue} overdue</span>}
        <ChevronDown className={`ml-auto h-5 w-5 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id="world-log-body" className="world-log-body" hidden={!open}>
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`quest-${g.id}`} data-quest-group={g.id}>
            <h3 id={`quest-${g.id}`} className={`label mt-3 mb-1.5 ${g.tone}`}>
              {g.title} · {g.items.length}
            </h3>
            {g.items.length === 0 ? (
              <p className="meta">Nothing here.</p>
            ) : (
              <>
              <ul className="space-y-1.5">
                {g.items.map((q) => (
                  <li key={q.key}>
                    <button type="button" className="world-quest" onClick={() => onPick(q)} data-quest={q.key}>
                      <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-[1.5px] border-edge ${DOT[q.state]}`} aria-hidden />
                      <span className="min-w-0">
                        <span className="block font-semibold">{q.title}</span>
                        <span className={`meta block ${q.state === "overdue" ? "text-bad" : ""}`}>
                          {q.state === "overdue" ? `Overdue · was due ${formatDate(q.due!)}` : q.state === "ahead" && q.start ? `Opens ${formatDate(q.start)}` : q.due ? `Due ${formatDate(q.due)}` : STOP_LABEL[q.state]}
                        </span>
                      </span>
                      {q.key === data.objective.key && <span className="chip ml-auto shrink-0 bg-accent-soft">Next</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {g.id === "overdue" && data.offMapOverdue > 0 && (
                <p className="meta mt-1.5" data-off-map>
                  +{data.offMapOverdue} more overdue {data.offMapOverdue === 1 ? "task that isn't a stop" : "tasks that aren't stops"} on the map — see Today.
                </p>
              )}
              </>
            )}
          </section>
        ))}
        <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-1 border-t-2 border-edge pt-3 text-[12px]" aria-label="Map legend" data-world-legend>
          {(["completed", "verified", "in_progress", "overdue", "not_started", "ahead"] as StopState[]).map((s) => (
            <li key={s} className="flex items-center gap-1">
              <span className={`h-3 w-3 rounded-full border-[1.5px] border-edge ${DOT[s]}`} aria-hidden />
              {STOP_LABEL[s]}
            </li>
          ))}
          <li className="flex items-center gap-1">
            <Image src={CHEST_IMG.closed} alt="" width={128} height={100} unoptimized className="h-auto w-5" /> Chest: opens at its milestone
          </li>
        </ul>
      </div>
    </aside>
  );
}
