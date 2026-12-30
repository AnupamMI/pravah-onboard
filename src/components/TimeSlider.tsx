"use client";
// HR / demo control: preview another date, in this browser only (the shared demo date never moves). Anchored to one
// joiner's journey day (Day −7 … Day 95). The server computes every snapshot for the previewed date; work already done
// stays done. While previewing, write actions (and agent runs, which write proposals) are off.
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { DEMO_TODAY } from "@/data/constants";
import { useData } from "@/lib/client/data";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { PREVIEW_NOTE } from "@/lib/preview";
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
  // TIME_SLIDER_MODE=shared moves the shared clock instead (no preview): "today" is then the demo date.
  const clock = snap.preview?.clock ?? (snap.today === DEMO_TODAY ? snap.today : DEMO_TODAY);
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
      <div className="flex flex-wrap items-center gap-2">
        <span className="meta">Follow</span>
        <select className="select" value={anchor.id} onChange={(e) => setAnchorId(e.target.value)} aria-label="Joiner to follow">
          {joiners.map((j) => (
            <option key={j.id} value={j.id}>{j.name}</option>
          ))}
        </select>
        <span className="ml-auto text-right">
          <span className="num text-2xl">Day {day}</span>
          <span className="meta block">{busy ? "applying…" : `${formatDate(date)}${snap.preview ? " · preview" : ""}`}</span>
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
        className="h-2 w-full cursor-pointer accent-[var(--accent)]"
        aria-label={`Simulated journey day for ${anchor.name}`}
        aria-valuetext={`Day ${day}, ${formatDate(date)}`}
      />
      <div className="num flex justify-between text-[12px] text-fg-2">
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
          <button key={label} type="button" className="btn btn-sm" onClick={() => commit(addDays(anchor.joining_date!, Number(d)))}>
            {label}
          </button>
        ))}
        <button type="button" className="btn btn-sm ml-auto bg-accent-soft" onClick={() => commit("reset")} disabled={!snap.preview && snap.today === DEMO_TODAY}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Back to today ({formatDate(clock)})
        </button>
      </div>
      <p className="meta">
        A preview in this browser only — everyone else keeps seeing {formatDate(clock)}. Due dates, overdue, health and survey windows recompute; work already done stays done. While previewing, write actions are off: {PREVIEW_NOTE.replace("Preview mode — ", "")}.
        {err && <span className="block font-semibold text-bad" role="alert">{err}</span>}
      </p>
    </div>
  );
}
