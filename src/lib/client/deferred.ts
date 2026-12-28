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
  state(): "pending" | "running" | "done" | "failed" | "cancelled";
}

export function deferAction(run: () => Promise<unknown>, opts: { ms?: number; onDone?: () => void; onError?: (e: unknown) => void; clock?: Clock } = {}): Deferred {
  const clock = opts.clock ?? realClock;
  const ms = opts.ms ?? UNDO_MS;
  let state: ReturnType<Deferred["state"]> = "pending";
  const id = clock.setTimeout(() => {
    if (state !== "pending") return;
    state = "running";
    run().then(
      () => {
        state = "done";
        opts.onDone?.();
      },
      (e) => {
        state = "failed";
        opts.onError?.(e);
      },
    );
  }, ms);
  return {
    until: clock.now() + ms,
    cancel() {
      if (state !== "pending") return false;
      state = "cancelled";
      clock.clearTimeout(id);
      return true;
    },
    state: () => state,
  };
}
