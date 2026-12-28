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

export function ControlCore({ state, label, size }: { state: CoreState; label: string; size: number }) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)", true);
  const [failed, setFailed] = useState(false);
  const onFail = useCallback(() => setFailed(true), []);
  return (
    <div role="img" aria-label={`AI core (the Coordinator): ${label}`} style={{ width: size, height: size }} className="relative shrink-0" data-core={reduced || failed ? "static" : "3d"}>
      {reduced || failed ? <CoreStatic state={state} /> : <CoreBlob state={state} className="h-full w-full" onFail={onFail} />}
    </div>
  );
}

/** Static drawing of the core: wire rings and a dot shell, red when urgent items wait. No animation. */
export function CoreStatic({ state }: { state: CoreState }) {
  const ink = state === "attention" ? "#d27a70" : "#a9a59b";
  const light = state === "attention" ? "#f3d9d4" : "#f3efe6";
  const dots = Array.from({ length: 36 }, (_, i) => {
    const a = (i / 36) * Math.PI * 2;
    return <circle key={i} cx={50 + Math.cos(a) * 44} cy={50 + Math.sin(a) * 44} r={0.7} fill={light} opacity={0.55} />;
  });
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden data-core-state={state}>
      {dots}
      <circle cx="50" cy="50" r="36" fill="none" stroke={ink} strokeWidth="0.6" strokeDasharray="1.5 1.5" />
      <ellipse cx="50" cy="50" rx="30" ry="12" fill="none" stroke={ink} strokeWidth="0.5" transform="rotate(-25 50 50)" />
      <ellipse cx="50" cy="50" rx="30" ry="12" fill="none" stroke={ink} strokeWidth="0.5" transform="rotate(35 50 50)" />
      <circle cx="50" cy="50" r="26" fill="#22211e" stroke={light} strokeWidth="0.8" />
      <circle cx="50" cy="50" r="6" fill={state === "attention" ? "#d27a70" : light} />
    </svg>
  );
}
