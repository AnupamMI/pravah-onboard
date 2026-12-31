"use client";
// "AI did this for you" (HR overview, top): what the AI and the agents did in the last 7 days, and the HR time that is
// worth at fixed, listed minutes per task (src/lib/workSaved.ts). Counts come from the server; nothing is estimated here.
import { Bot, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { EXTRA_KINDS, EXTRA_LABEL, EXTRA_MINUTES, extraAssumptions, LEARNING_LABEL, LEARNING_UPDATE_MINUTES, learningAssumption, MINUTES_PER_TASK, WORK_LABEL, WORK_ORDER, WORK_WINDOW_DAYS, workAssumptions, type WorkSummary } from "@/lib/workSaved";
import { Tip, TipBody } from "./Tip";
import { Skeleton } from "./ui";

export function AiWorkCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const key = `${me.id}|${snap.today}|${snap.stamp ?? ""}`;
  const [res, setRes] = useState<{ key: string; r: WorkSummary | null } | null>(null);
  useEffect(() => {
    let live = true;
    post<WorkSummary>("/api/work-saved", { actorId: me.id })
      .then((r) => live && setRes({ key, r }))
      .catch(() => live && setRes({ key, r: null }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const w = res?.r;
  return (
    <section className="card" aria-label="AI did this for you" data-ai-work>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-accent-text" aria-hidden />
          <h2 className="text-[19px] leading-[26px] font-semibold">AI did this for you</h2>
          <span className="chip bg-neutral-soft">estimate</span>
          <Tip
            content={
              <TipBody
                title="How the hours are worked out"
                lines={[
                  `Counts: the last ${WORK_WINDOW_DAYS} days up to the demo's today, from the activity log, proposals, knowledge checks and anonymous questions. Ask Pravah answers (once per question per day) and new scenarios carry the real time, so they count over the last ${WORK_WINDOW_DAYS} real days.`,
                  "Minutes per task (fixed assumptions):",
                  ...workAssumptions(),
                  learningAssumption(),
                  ...extraAssumptions(),
                  "Hours = Σ count × minutes ÷ 60. An estimate, not a measurement.",
                ]}
              />
            }
          >
            <button type="button" className="rounded-full p-0.5 text-fg-2 hover:text-fg" aria-label="How the estimated hours saved are worked out">
              <Info className="h-4 w-4" aria-hidden />
            </button>
          </Tip>
        </div>
        {w && (
          <span className="meta">
            {formatDate(w.from)} – {formatDate(w.to)}
          </span>
        )}
      </div>
      {!res ? (
        <Skeleton rows={2} className="mt-4 h-10" />
      ) : !w ? (
        <p className="meta mt-3">Couldn&apos;t load the summary right now.</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-[auto_1fr] md:items-center md:gap-8">
          <div className="panel border-2 border-edge px-5 py-4">
            <div className="num text-[34px] leading-[40px] font-bold" data-hours>
              ≈ {w.hours} h
            </div>
            <div className="meta">of HR work saved (estimate)</div>
            <p className="mt-2 text-fg-2" data-approved>
              You approved <b className="font-semibold text-fg">{w.approvedByYou}</b> item{w.approvedByYou === 1 ? "" : "s"}
              {w.approvedByOthers > 0 ? `; managers approved ${w.approvedByOthers}` : ""}.
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2" aria-label="What the AI did">
            {WORK_ORDER.map((k) => {
              const n = w.counts[k];
              return (
                <li key={k} className={`flex items-baseline gap-2 ${n ? "" : "text-fg-3"}`} data-work={k}>
                  <span className="num w-8 shrink-0 text-right font-semibold">{n}</span>
                  <span className="min-w-0 flex-1">{n === 1 ? WORK_LABEL[k].one : WORK_LABEL[k].many}</span>
                  <span className="meta shrink-0" title={`${MINUTES_PER_TASK[k]} min each`}>
                    {n * MINUTES_PER_TASK[k]} min
                  </span>
                </li>
              );
            })}
            <li className={`flex items-baseline gap-2 ${w.learningUpdates ? "" : "text-fg-3"}`} data-work="learning_update">
              <span className="num w-8 shrink-0 text-right font-semibold">{w.learningUpdates}</span>
              <span className="min-w-0 flex-1">{w.learningUpdates === 1 ? LEARNING_LABEL.one : LEARNING_LABEL.many}</span>
              <span className="meta shrink-0" title={`${LEARNING_UPDATE_MINUTES} min each`}>
                {w.learningUpdates * LEARNING_UPDATE_MINUTES} min
              </span>
            </li>
            {EXTRA_KINDS.map((k) => {
              const n = w.extras?.[k] ?? 0;
              return (
                <li key={k} className={`flex items-baseline gap-2 ${n ? "" : "text-fg-3"}`} data-work={k}>
                  <span className="num w-8 shrink-0 text-right font-semibold">{n}</span>
                  <span className="min-w-0 flex-1">{n === 1 ? EXTRA_LABEL[k].one : EXTRA_LABEL[k].many}</span>
                  <span className="meta shrink-0" title={`${EXTRA_MINUTES[k]} min each`}>
                    {n * EXTRA_MINUTES[k]} min
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The manager's smaller version: "AI saved you ≈ X hours this week", for their own joiners only. */
export function ManagerAiSaved({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const key = `${me.id}|${snap.today}|${snap.stamp ?? ""}`;
  const [res, setRes] = useState<{ key: string; r: WorkSummary | null } | null>(null);
  useEffect(() => {
    let live = true;
    post<WorkSummary>("/api/work-saved", { actorId: me.id, scope: "manager" })
      .then((r) => live && setRes({ key, r }))
      .catch(() => live && setRes({ key, r: null }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const w = res?.r;
  if (!w) return null;
  const top = WORK_ORDER.filter((k) => w.counts[k] > 0)
    .sort((a, b) => w.counts[b] * MINUTES_PER_TASK[b] - w.counts[a] * MINUTES_PER_TASK[a])
    .slice(0, 3);
  return (
    <section className="card flex flex-wrap items-center gap-x-4 gap-y-2 py-3" aria-label="AI saved you time (estimate)" data-manager-ai-work>
      <Bot className="h-5 w-5 text-accent-text" aria-hidden />
      <p className="font-semibold" data-hours>
        AI saved you ≈ {w.hours} hours this week (estimate)
      </p>
      <span className="meta">
        {top.length ? top.map((k) => `${w.counts[k]} ${w.counts[k] === 1 ? WORK_LABEL[k].one : WORK_LABEL[k].many}`).join(" · ") : "nothing yet for your joiners"}
        {w.learningUpdates ? ` · ${w.learningUpdates} ${w.learningUpdates === 1 ? LEARNING_LABEL.one : LEARNING_LABEL.many}` : ""}
        {EXTRA_KINDS.filter((k) => w.extras?.[k]).map((k) => ` · ${w.extras[k]} ${w.extras[k] === 1 ? EXTRA_LABEL[k].one : EXTRA_LABEL[k].many}`).join("")}
      </span>
      <Tip content={<TipBody title="How it's worked out" lines={[`Your joiners only, the last ${WORK_WINDOW_DAYS} days. Minutes per task (fixed assumptions):`, ...workAssumptions(), learningAssumption(), ...extraAssumptions(), "An estimate, not a measurement."]} />}>
        <button type="button" className="ml-auto rounded-full p-0.5 text-fg-2 hover:text-fg" aria-label="How the time saved is worked out">
          <Info className="h-4 w-4" aria-hidden />
        </button>
      </Tip>
    </section>
  );
}
