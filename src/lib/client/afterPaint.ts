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
