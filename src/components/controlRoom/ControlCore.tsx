"use client";
// The AI core on /hr/ai. The 3D blob (three.js) is loaded only here, only in the browser (next/dynamic, ssr: false),
// so no other page ships three.js. Reduced motion, no WebGL, or still loading → a static drawing of the core.
// Either way the element is role="img" with the state in its label; all the information is also on the page as text.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { CoreState } from "@/lib/controlRoom";
import { CoreStatic } from "./CoreStatic";

export { CoreStatic };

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
  // The 3D core (three.js) starts once the browser is idle, after the numbers are on screen; until then the static core.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (reduced) return;
    const ric = typeof requestIdleCallback === "function";
    const id = ric ? requestIdleCallback(() => setIdle(true), { timeout: 2500 }) : window.setTimeout(() => setIdle(true), 1200);
    return () => (ric ? cancelIdleCallback(id) : clearTimeout(id));
  }, [reduced]);
  const onFail = useCallback(() => setFailed(true), []);
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": `AI core (the Coordinator): ${label}` };
  return (
    <span {...a11y} style={{ width: size, height: size }} className="relative block shrink-0" data-core={reduced || failed ? "static" : "3d"}>
      {reduced || failed || !idle ? <CoreStatic state={state} /> : <CoreBlob state={state} className="h-full w-full" onFail={onFail} ripple={ripple} calm={calm} />}
      {!(reduced || failed) && state === "attention" && <span className="cr-ring" aria-hidden data-urgent-ring />}
    </span>
  );
}
