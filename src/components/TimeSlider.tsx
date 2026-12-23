"use client";
// HR / demo control: move the simulated date. Anchored to one joiner's journey day (Day −7 … Day 95).
// Moving the date never undoes work — it only changes what is due, overdue and open.
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { DEMO_TODAY } from "@/data/constants";
import { useData } from "@/lib/client/data";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";

const MIN_DAY = -7;
const MAX_DAY = 95;

export function TimeSlider({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const joiners = snap.employees.filter((e) => e.role === "joiner" && e.joining_date);
  const [anchorId, setAnchorId] = useState(joiners.find((j) => j.id === "emp_sneha")?.id ?? joiners[0]?.id);
  const anchor = joiners.find((j) => j.id === anchorId) ?? joiners[0];
  const serverDay = anchor ? diffDays(anchor.joining_date!, snap.today) : 0;
  const [draft, setDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!anchor) return null;
  const day = draft ?? serverDay;
  const date = addDays(anchor.joining_date!, day);

  const commit = async (today: string) => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/clock", { actorId: me.id, today });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setDraft(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fg-3">Follow</span>
        <select className="rounded-lg bg-surface-2 px-2 py-1 text-sm" value={anchor.id} onChange={(e) => setAnchorId(e.target.value)} aria-label="Joiner to follow">
          {joiners.map((j) => (
            <option key={j.id} value={j.id}>{j.name}</option>
          ))}
        </select>
        <span className="ml-auto font-semibold">
          Day {day} · {formatDate(date)}
          {busy && <span className="ml-1 text-xs font-normal text-fg-3">applying…</span>}
        </span>
      </div>
      <input
        type="range"
        min={MIN_DAY}
        max={MAX_DAY}
        value={Math.min(MAX_DAY, Math.max(MIN_DAY, day))}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={() => draft !== null && commit(addDays(anchor.joining_date!, draft))}
        onKeyUp={() => draft !== null && commit(addDays(anchor.joining_date!, draft))}
        className="w-full accent-[var(--accent)]"
        aria-label={`Simulated journey day for ${anchor.name}`}
        aria-valuetext={`Day ${day}, ${formatDate(date)}`}
      />
      <div className="flex justify-between text-[10px] text-fg-3">
        <span>Day −7</span>
        <span>Day 30</span>
        <span>Day 60</span>
        <span>Day 95</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {[
          ["Day 1", 1],
          ["Day 8", 8],
          ["Day 31", 31],
          ["Day 89", 89],
        ].map(([label, d]) => (
          <button key={label} type="button" className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-fg-2 hover:text-fg" onClick={() => commit(addDays(anchor.joining_date!, Number(d)))}>
            {label}
          </button>
        ))}
        <button type="button" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline" onClick={() => commit("reset")} disabled={snap.today === DEMO_TODAY}>
          <RotateCcw className="h-3 w-3" aria-hidden /> Reset to demo day ({formatDate(DEMO_TODAY)})
        </button>
      </div>
      <p className="text-xs text-fg-3">
        Moves the simulated date for everyone: due, overdue, health and survey windows recompute. Work already done stays done.
        {err && <span className="block text-bad">{err}</span>}
      </p>
    </div>
  );
}
