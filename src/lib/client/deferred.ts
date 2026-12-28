// "Approve" with a 10-second undo: nothing is written until the window ends; Undo inside it means nothing is written
// at all. The write itself is unchanged (same atomic route, same 409 on a conflict). Pure — no React, tested.
export const UNDO_MS = 10_000;

export interface Clock {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  now: () => number;
}
const realClock: Clock = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>), now: () => Date.now() };

export interface Deferred {
  /** When the write will happen (ms since epoch). */
  until: number;
  /** Undo: true if it was still pending (then nothing is ever written). */
  cancel(): boolean;
  /**
   * The page is going away: write now instead of waiting (with `opts.now`, e.g. a keepalive request, if given).
   * True if it was still pending. After this the timer does nothing, so the write happens exactly once.
   */
  flush(): boolean;
  state(): "pending" | "running" | "done" | "failed" | "cancelled";
}

export function deferAction(
  run: () => Promise<unknown>,
  opts: { ms?: number; onDone?: () => void; onError?: (e: unknown) => void; clock?: Clock; now?: () => Promise<unknown> } = {},
): Deferred {
  const clock = opts.clock ?? realClock;
  const ms = opts.ms ?? UNDO_MS;
  let state: ReturnType<Deferred["state"]> = "pending";
  const go = (fn: () => Promise<unknown>) => {
    if (state !== "pending") return false;
    state = "running";
    fn().then(
      () => {
        state = "done";
        opts.onDone?.();
      },
      (e) => {
        state = "failed";
        opts.onError?.(e);
      },
    );
    return true;
  };
  const id = clock.setTimeout(() => go(run), ms);
  return {
    until: clock.now() + ms,
    cancel() {
      if (state !== "pending") return false;
      state = "cancelled";
      clock.clearTimeout(id);
      return true;
    },
    flush() {
      if (state !== "pending") return false;
      clock.clearTimeout(id);
      return go(opts.now ?? run);
    },
    state: () => state,
  };
}

/** Minimal shapes of window/document, so this is testable without a browser. */
interface Listens {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

/**
 * Call `fn` when the page is closed, reloaded, navigated away from or hidden (tab switch, app switch on a phone —
 * often the last event a mobile browser fires). Returns an unsubscribe function.
 */
export function onPageLeave(win: Listens, doc: Listens & { visibilityState: string }, fn: () => void): () => void {
  const hide = () => fn();
  const vis = () => {
    if (doc.visibilityState === "hidden") fn();
  };
  win.addEventListener("pagehide", hide);
  doc.addEventListener("visibilitychange", vis);
  return () => {
    win.removeEventListener("pagehide", hide);
    doc.removeEventListener("visibilitychange", vis);
  };
}
