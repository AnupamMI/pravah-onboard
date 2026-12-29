"use client";
// Runs started from this tab and still in flight — so the top nav's AI Control Room dot pulses at once for the person
// who pressed "Run agents now" (other viewers see the run through the snapshot).
import { useSyncExternalStore } from "react";

let inFlight = 0;
const runListeners = new Set<() => void>();
export const setInFlight = (d: number) => {
  inFlight = Math.max(0, inFlight + d);
  runListeners.forEach((l) => l());
};
export function useLocalRunInFlight(): boolean {
  return useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    () => inFlight > 0,
    () => false,
  );
}
