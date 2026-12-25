// Risk agent: recomputes health with the existing rules (src/lib/health.ts) and reports band changes.
// Reads: employees, tasks, feedback. Writes: nothing (only messages via the Coordinator).
import { BAND_LABEL, computeHealth } from "../health";
import type { Employee, Snapshot } from "../types";
import type { BandInfo, Line } from "./types";

export function computeBands(snap: Snapshot, joiners: Employee[]): Record<string, BandInfo> {
  return Object.fromEntries(
    joiners.map((j) => {
      const h = computeHealth(j, snap.tasks.filter((t) => t.employee_id === j.id), snap.feedback, snap.today, snap.quiz_attempts, snap.pulses);
      return [j.id, { score: h.score, band: h.band }];
    }),
  );
}

export function riskLines(joiners: Employee[], now: Record<string, BandInfo>, before: Record<string, BandInfo> | null): Line[] {
  const first = (j: Employee) => j.name.split(" ")[0];
  if (before) {
    const fresh: Line[] = joiners
      .filter((j) => !before[j.id])
      .map((j) => ({ from: "risk", to: "coordinator", text: `${first(j)} is new: ${BAND_LABEL[now[j.id].band]} (health ${now[j.id].score}/100).`, joiner_ids: [j.id] }));
    const moved = joiners.filter((j) => before[j.id] && before[j.id].band !== now[j.id].band);
    if (!moved.length && !fresh.length) return [{ from: "risk", to: "coordinator", text: `No band changes since the last run (${joiners.length} joiner${joiners.length > 1 ? "s" : ""} checked).` }];
    return [...fresh, ...moved.map((j): Line => ({
      from: "risk",
      to: "coordinator",
      text: `${first(j)} moved from ${BAND_LABEL[before[j.id].band]} to ${BAND_LABEL[now[j.id].band]} (health ${now[j.id].score}/100).`,
      joiner_ids: [j.id],
    }))];
  }
  const notOk = joiners.filter((j) => now[j.id].band !== "on_track").sort((a, b) => now[a.id].score - now[b.id].score);
  if (!notOk.length) return [{ from: "risk", to: "coordinator", text: `All ${joiners.length} joiners are On track.` }];
  return notOk.map((j) => ({ from: "risk", to: "coordinator", text: `${first(j)} is ${BAND_LABEL[now[j.id].band]} (health ${now[j.id].score}/100).`, joiner_ids: [j.id] }));
}
