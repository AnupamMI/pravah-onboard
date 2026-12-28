// Setup scripts stop on their own at SETUP_DEADLINE (default 30 Dec 2026 18:00 IST) so the live AI quotas are fully
// fresh on send day. Before the deadline: a timer ends the process at it (mid-run is fine — every write is complete
// or not made). After it: the script refuses to start.
import { setupDeadline, setupDeadlinePassed } from "../src/lib/modelChain";

export function stopAtDeadline(name: string): void {
  const at = setupDeadline();
  if (setupDeadlinePassed()) {
    console.log(`${name}: setup closed at ${at.toISOString()} (SETUP_DEADLINE) — the live quotas stay fresh. Nothing done.`);
    process.exit(0);
  }
  const ms = at.getTime() - Date.now();
  // setTimeout's limit is ~24.8 days; re-arm for longer waits.
  const arm = (left: number) =>
    setTimeout(() => {
      const rest = at.getTime() - Date.now();
      if (rest > 1000) return arm(rest);
      console.log(`\n${name}: reached SETUP_DEADLINE (${at.toISOString()}) — stopping so the live quotas stay fresh.`);
      process.exit(0);
    }, Math.min(left, 2_000_000_000)).unref();
  arm(ms);
}
