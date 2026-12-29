"use client";
// false on the first render, true once the browser has painted it. Lets a page show what's on screen first and
// mount the rest (or start loading heavy code) a frame later — the first paint isn't held up by work nobody sees yet.
import { useEffect, useState } from "react";

export function useAfterPaint(): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const raf = requestAnimationFrame(() => (t = setTimeout(() => setDone(true), 0)));
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, []);
  return done;
}

/** Runs `fn` when the browser is idle (at the latest after `timeout` ms); the returned function cancels it. */
export function whenIdle(fn: () => void, timeout = 2000): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(fn, Math.min(timeout, 600));
  return () => clearTimeout(t);
}

/** false until the browser is idle after the first paint: for decoration that shouldn't compete with the content. */
export function useIdle(timeout = 2000): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => whenIdle(() => setDone(true), timeout), [timeout]);
  return done;
}
