"use client";
// The AI core on /hr/ai. The 3D blob (three.js) is loaded only here, only in the browser (next/dynamic, ssr: false),
// so no other page ships three.js. Reduced motion, no WebGL, or still loading → a static drawing of the core.
// Either way the element is role="img" with the state in its label; all the information is also on the page as text.
import dynamic from "next/dynamic";
import { useCallback, useState, useSyncExternalStore } from "react";
import type { CoreState } from "@/lib/controlRoom";

const CoreBlob = dynamic(() => import("./CoreBlob"), { ssr: false, loading: () => <CoreStatic state="idle" /> });

export function useMedia(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** `decorative`: the core sits inside a button that has its own label (the AI-team toggle), so no img role here. */
export function ControlCore({ state, label, size, forceStatic = false, decorative = false, ripple = 0, calm = false }: { state: CoreState; label: string; size: number; forceStatic?: boolean; decorative?: boolean; ripple?: number; calm?: boolean }) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)", true) || forceStatic;
  const [failed, setFailed] = useState(false);
  const onFail = useCallback(() => setFailed(true), []);
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": `AI core (the Coordinator): ${label}` };
  return (
    <span {...a11y} style={{ width: size, height: size }} className="relative block shrink-0" data-core={reduced || failed ? "static" : "3d"}>
      {reduced || failed ? <CoreStatic state={state} /> : <CoreBlob state={state} className="h-full w-full" onFail={onFail} ripple={ripple} calm={calm} />}
      {!(reduced || failed) && state === "attention" && <span className="cr-ring" aria-hidden data-urgent-ring />}
    </span>
  );
}

/** Static drawing of the core, matching the 3D one: a sparse particle halo, a soft inner core (two stepped discs — no
 *  gradient), a few thin wire rings, all in the theme's variables (the same --cr-core-* as the 3D core). The outer
 *  dashed ring turns red when urgent items wait. No animation. */
const HALO = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: 70 }, () => {
    const a = rnd() * Math.PI * 2;
    const r = 40 + rnd() * 8;
    // Rounded: the server and the browser must print the same numbers (Math.cos/sin can differ in the last digits).
    const round = (v: number) => Math.round(v * 100) / 100;
    return { x: round(50 + Math.cos(a) * r), y: round(50 + Math.sin(a) * r), r: round(0.45 + rnd() * 0.5) };
  });
})();

export function CoreStatic({ state }: { state: CoreState }) {
  const urgent = state === "attention";
  const ring = urgent ? "var(--cr-red)" : "var(--cr-core-wire)";
  const wire = { stroke: "var(--cr-core-wire)", strokeOpacity: "var(--cr-core-wire-opacity)" } as React.CSSProperties;
  const glow = { fill: "var(--cr-core-glow)", fillOpacity: "var(--cr-core-glow-opacity)" } as React.CSSProperties;
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden data-core-state={state}>
      {HALO.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={d.r} style={{ fill: "var(--cr-core-halo)", fillOpacity: "var(--cr-core-halo-opacity)" }} />
      ))}
      <circle cx="50" cy="50" r="37" fill="none" style={{ stroke: ring }} strokeWidth={urgent ? 1.2 : 0.5} strokeDasharray="1.5 1.5" />
      <circle cx="50" cy="50" r="22" style={glow} />
      <circle cx="50" cy="50" r="13" style={glow} />
      <g fill="none" strokeWidth="0.45" style={wire}>
        <circle cx="50" cy="50" r="30" />
        <ellipse cx="50" cy="50" rx="30" ry="10" />
        <ellipse cx="50" cy="50" rx="30" ry="21" />
        <ellipse cx="50" cy="50" rx="10" ry="30" />
        <ellipse cx="50" cy="50" rx="21" ry="30" />
        <ellipse cx="50" cy="50" rx="30" ry="12" transform="rotate(35 50 50)" />
      </g>
    </svg>
  );
}
