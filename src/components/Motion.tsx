"use client";
// Small micro-interactions, built on Motion. Every one respects prefers-reduced-motion: with it on, changes are
// instant (no glide, no fill, no scale) — MotionConfig reducedMotion="user" plus explicit checks where needed.
//   • GlidePill     — the sliding highlight behind the selected tab / toggle option.
//   • ProgressButton — the button shows its own state: idle → "Working…" (spinner + bar) → "Done ✓" → idle.
//   • HoldButton    — press and hold ~1 s (filling ring) to confirm; keyboard and screen readers get a
//                      two-step confirm instead (Enter → "Confirm?" → Enter).
import { LazyMotion, m, MotionConfig, useReducedMotion } from "motion/react";
import { Check, Loader2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const loadFeatures = () => import("./motionFeatures").then((r) => r.default);

/** Wraps the app: Motion's features load after first paint; reduced motion follows the user's setting. */
export function MotionRoot({ children }: { children: React.ReactNode }) {
  return (
    <LazyMotion features={loadFeatures}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// ------------------------------------------------------------------ GlidePill
/**
 * The selected option's highlight, as ONE pill that glides between options. Put it first inside a `relative`
 * container whose options carry `data-glide-key`; `active` is the selected key. Until it has measured, the
 * container has no data-glide="ready", so options keep their own highlight (no flash before hydration).
 * The pill moves by transform only, so it never counts as a layout shift.
 * It finds the container as its own parent: a parent's ref isn't attached yet when a child's layout effect runs.
 */
export function GlidePill({ active, className }: { active: string | null; className: string }) {
  // `instant`: the first placement and a resize jump into place; a change of selection glides.
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number; instant: boolean } | null>(null);
  const self = useRef<HTMLSpanElement>(null);
  useIsoLayoutEffect(() => {
    const root = self.current?.parentElement;
    if (!root) return;
    const measure = (instant: boolean) => {
      const el = active === null ? null : root.querySelector<HTMLElement>(`[data-glide-key="${CSS.escape(active)}"]`);
      if (!el) return setBox(null);
      const next = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      setBox((prev) => ({ ...next, instant: instant || prev === null }));
    };
    measure(false);
    root.dataset.glide = "ready";
    let seen = false;
    const ro = new ResizeObserver(() => {
      if (seen) measure(true);
      seen = true; // the observer's first call is the initial size, already measured
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, [active]);
  // Plain CSS, not Motion: Motion's features load after first paint, and a pill placed before they arrived was never
  // drawn (0×0) until the selection changed. A CSS transition draws the first placement at once and still glides;
  // `motion-reduce` makes it instant.
  return (
    <span
      ref={self}
      aria-hidden
      className={`pointer-events-none absolute top-0 left-0 motion-reduce:!transition-none ${className}`}
      style={
        box
          ? {
              transform: `translate(${box.x}px, ${box.y}px)`,
              width: box.w,
              height: box.h,
              transition: box.instant ? "none" : "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1)",
            }
          : { display: "none" }
      }
    />
  );
}

// ------------------------------------------------------------------ ProgressButton
export type Phase = "idle" | "working" | "done" | "error";
export const DONE_MS = 1500;
export const ERROR_MS = 4000;

/**
 * idle → working (while `busy`) → done for 1.5 s, or error for 4 s if `failed` → idle. Pure transitions on the
 * `busy` edge, so it works for a local request and for a server run that other tabs can start too.
 */
export function usePhase(busy: boolean, failed: boolean): Phase {
  const [prevBusy, setPrevBusy] = useState(busy);
  const [settled, setSettled] = useState<"done" | "error" | null>(null);
  // On the busy → idle edge (adjusting state while rendering, not in an effect): done, or error if it failed.
  if (busy !== prevBusy) {
    setPrevBusy(busy);
    setSettled(busy ? null : failed ? "error" : "done");
  }
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(() => setSettled(null), settled === "error" ? ERROR_MS : DONE_MS);
    return () => clearTimeout(t);
  }, [settled]);
  return busy ? "working" : (settled ?? "idle");
}

export const PHASE_TEXT = { working: "Working…", done: "Done ✓", error: "Couldn't — try again" } as const;

/**
 * A button that shows its state inside itself. All labels share one grid cell, so the button keeps the width of
 * the longest and nothing around it moves. The state also goes to a polite live region for screen readers.
 */
export function ProgressButton({
  busy,
  failed = false,
  icon,
  children,
  className = "btn btn-sm",
  disabled,
  onClick,
  srDone = PHASE_TEXT.done,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { busy: boolean; failed?: boolean; icon?: React.ReactNode; children: React.ReactNode; srDone?: string }) {
  const phase = usePhase(busy, failed);
  return (
    <>
      <button type="button" {...rest} className={`${className} relative overflow-hidden`} disabled={disabled || phase === "working"} aria-busy={phase === "working" || undefined} onClick={onClick}>
        <PhaseLabel phase={phase} icon={icon}>
          {children}
        </PhaseLabel>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {phase === "working" ? PHASE_TEXT.working : phase === "done" ? srDone : phase === "error" ? PHASE_TEXT.error : ""}
      </span>
    </>
  );
}

function PhaseLabel({ phase, icon, children }: { phase: Phase; icon?: React.ReactNode; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const cell = (p: Phase, body: React.ReactNode) => (
    <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2" style={{ visibility: phase === p ? "visible" : "hidden" }} aria-hidden={phase !== p || undefined}>
      {body}
    </span>
  );
  return (
    <>
      <span className="grid">
        {cell("idle", <>{icon}{children}</>)}
        {cell("working", <><Loader2 className="spin h-4 w-4" aria-hidden />{PHASE_TEXT.working}</>)}
        {cell("done", <><Check className="h-4 w-4" strokeWidth={3} aria-hidden />Done</>)}
        {cell("error", PHASE_TEXT.error)}
      </span>
      {phase === "working" && (
        // A thin bar along the bottom edge: sliding while working; still (but visible) with reduced motion.
        <span className="absolute inset-x-0 bottom-0 h-[3px] overflow-hidden" aria-hidden>
          <m.span className="block h-full w-1/3 bg-current opacity-60" initial={{ x: "-100%" }} animate={reduce ? { x: "100%" } : { x: ["-100%", "300%"] }} transition={reduce ? { duration: 0 } : { duration: 1.1, ease: "easeInOut", repeat: Infinity }} />
        </span>
      )}
    </>
  );
}

// ------------------------------------------------------------------ HoldButton
export const HOLD_MS = 1000;
const CONFIRM_MS = 5000;

/**
 * For the two actions that are hard to take back (mark someone as leaving; issue a signed letter).
 * Mouse / touch / pen: press and hold ~1 s while a ring fills; letting go early cancels ("Hold to confirm").
 * Keyboard and screen readers (a click with no pointer press), and anyone with reduced motion: a normal two-step
 * confirm — the first activation turns the button into "Confirm?", the second (within 5 s) confirms; Esc or
 * moving away cancels.
 */
export function HoldButton({
  onConfirm,
  children,
  confirmLabel = "Confirm?",
  icon,
  className = "btn-primary btn-sm",
  disabled,
  busy = false,
  failed = false,
  srDone,
}: {
  onConfirm: () => void;
  children: React.ReactNode;
  confirmLabel?: string;
  icon?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  busy?: boolean;
  failed?: boolean;
  srDone?: string;
}) {
  const reduce = useReducedMotion();
  const phase = usePhase(busy, failed);
  const [holding, setHolding] = useState(false);
  const [arming, setArming] = useState(false); // two-step: waiting for the second activation
  const [hint, setHint] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerPress = useRef(false);
  const fired = useRef(false);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const cancelHold = useCallback((why?: string) => {
    clear();
    setHolding(false);
    if (why) setHint(why);
  }, []);
  useEffect(() => clear, []);
  useEffect(() => {
    if (!arming) return;
    const t = setTimeout(() => setArming(false), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [arming]);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(""), 2500);
    return () => clearTimeout(t);
  }, [hint]);

  const inactive = disabled || phase === "working";
  const onPointerDown = (e: React.PointerEvent) => {
    if (inactive || e.button !== 0) return;
    pointerPress.current = true;
    fired.current = false;
    if (reduce) return; // reduced motion: the click below runs the two-step confirm
    setHint("");
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      fired.current = true;
      setHolding(false);
      onConfirm();
    }, HOLD_MS);
  };
  const onPointerUp = () => {
    if (holding && !fired.current) cancelHold("Hold to confirm — keep pressing for a second");
  };
  const onClick = (e: React.MouseEvent) => {
    const fromPointer = pointerPress.current && e.detail > 0;
    pointerPress.current = false;
    if (inactive) return;
    if (fromPointer && !reduce) return; // the hold decides
    // Keyboard, screen reader, or reduced motion: two steps.
    if (arming) {
      setArming(false);
      onConfirm();
    } else {
      setArming(true);
    }
  };
  const label = arming ? confirmLabel : children;
  const live = arming ? `${confirmLabel} Press again to confirm.` : hint;
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        className={`${className} hold-btn relative overflow-hidden select-none ${arming ? "hold-arming" : ""}`}
        disabled={inactive}
        aria-busy={phase === "working" || undefined}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={() => holding && cancelHold("Hold to confirm — keep pressing for a second")}
        onPointerCancel={() => cancelHold()}
        onContextMenu={(e) => holding && e.preventDefault()}
        onKeyDown={(e) => e.key === "Escape" && arming && setArming(false)}
        onBlur={() => setArming(false)}
        onClick={onClick}
      >
        {phase === "idle" && !reduce && (
          <span className="hold-ring" aria-hidden>
            <svg viewBox="0 0 20 20" className="h-4 w-4 -rotate-90">
              <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2.5" />
              <m.circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" initial={false} animate={{ pathLength: holding ? 1 : 0 }} transition={holding ? { duration: HOLD_MS / 1000, ease: "linear" } : { duration: 0.15 }} />
            </svg>
          </span>
        )}
        <PhaseLabel phase={phase} icon={reduce || phase !== "idle" ? icon : undefined}>
          {label}
        </PhaseLabel>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {phase === "working" ? PHASE_TEXT.working : phase === "done" ? (srDone ?? PHASE_TEXT.done) : phase === "error" ? PHASE_TEXT.error : live}
      </span>
      {hint && (
        // Floats under the button, so it appearing and going never moves anything.
        <span className="meta pointer-events-none absolute top-full left-0 z-10 mt-1 rounded-[6px] bg-surface px-1.5 whitespace-nowrap" aria-hidden>
          {hint}
        </span>
      )}
    </span>
  );
}
