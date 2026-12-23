"use client";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays, formatDate } from "@/lib/dates";
import { isOverdue, outcomeProgress, surveyOpen, thisWeek } from "@/lib/rules";
import type { Phase, Snapshot, Task } from "@/lib/types";
import { joinerSummary, PHASE_LABEL } from "@/lib/views";
import { AppShell } from "./AppShell";
import { ActivityPanel, DocViewer, FeedbackForm, TaskRow } from "./shared";
import { Empty, PersonCard, Ring, Section } from "./ui";

export function JoinerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "joiner");
  return <AppShell me={me}>{snap && me && <JoinerView snap={snap} meId={me.id} />}</AppShell>;
}

function JoinerView({ snap, meId }: { snap: Snapshot; meId: string }) {
  const me = snap.employees.find((e) => e.id === meId)!;
  const s = joinerSummary(snap, me);
  const [docId, setDocId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const week = thisWeek(s.tasks, snap.today);
  const rings = outcomeProgress(s.tasks);
  const s30 = surveyOpen("day30_survey", s.tasks, snap.today);
  const s90 = surveyOpen("day90_survey", s.tasks, snap.today);
  const dayLabel = s.day < 0 ? `${-s.day} days to go` : `Day ${s.day}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-1">
        <p className="label">New joiner · {me.department}</p>
        <h1 className="text-2xl font-semibold">Hi {me.name.split(" ")[0]} — {dayLabel} of 90</h1>
        <p className="text-sm text-fg-2">
          {me.designation} · joined {formatDate(me.joining_date!)} · {s.phase === "done" ? "Journey complete" : PHASE_LABEL[s.phase]}
        </p>
      </div>

      <Section title="Your 90-day journey" hint="Phase bands, today marker and every task as a dot on its due day. Hover a dot for details.">
        <Timeline tasks={s.tasks} joining={me.joining_date!} today={snap.today} />
      </Section>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Section
            title="This week"
            hint="Due in the next 7 days, plus anything overdue. Update your own tasks — your manager and HR see it instantly."
            action={<button type="button" className="btn text-xs" onClick={() => setShowAll((v) => !v)}>{showAll ? "This week only" : "All tasks"}</button>}
          >
            {showAll ? (
              <AllTasks snap={snap} tasks={s.tasks} meId={me.id} onOpenDoc={setDocId} />
            ) : week.length === 0 ? (
              <Empty>Nothing due this week. Enjoy it.</Empty>
            ) : (
              <ul className="space-y-2">
                {week.map((t) => (
                  <TaskRow key={t.id} task={t} snap={snap} me={me} onOpenDoc={setDocId} />
                ))}
              </ul>
            )}
          </Section>

          {(s30 || s90) && (
            <Section title={s30 ? "30-Day Experience Survey is open" : "90-Day Experience Survey is open"} hint="Five minutes. Your answers go to your manager and your People Partner.">
              <FeedbackForm me={me} joiner={me} kind={s30 ? "day30_survey" : "day90_survey"} title="How is your onboarding going?" />
            </Section>
          )}

          <Section title="Policies & learning" hint="Everything linked from your activities">
            <ul className="grid gap-2 sm:grid-cols-2">
              {snap.documents
                .filter((d) => !d.department || d.department === me.department)
                .map((d) => (
                  <li key={d.id}>
                    <button type="button" onClick={() => setDocId(d.id)} className="w-full rounded-xl border border-line p-3 text-left hover:bg-surface-2">
                      <div className="label">{d.kind.replace("_", " ")}</div>
                      <div className="text-sm font-medium">{d.title}</div>
                    </button>
                  </li>
                ))}
            </ul>
          </Section>
        </div>

        <div className="space-y-4">
          <Section title="Progress" hint={`Expected by today: ${s.expected}%`}>
            <div className="flex justify-center">
              <Ring pct={s.progress} size={124} stroke={10} label="Overall" sub={`${s.tasks.filter((t) => t.status === "completed").length} of ${s.tasks.length} tasks done`} />
            </div>
            <div className="mt-4 label text-center">By Day 90</div>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2">
              {rings.map((r) => (
                <Ring key={r.tag} pct={r.pct} size={64} stroke={6} label={r.label} tone="ok" />
              ))}
            </div>
          </Section>
          <Section title="Your people">
            <div className="space-y-2">
              <PersonCard person={s.manager} role="Manager" />
              <PersonCard person={s.buddy} role="Buddy" />
              <PersonCard person={snap.employees.find((e) => e.role === "hr") ?? null} role="People Partner" />
            </div>
          </Section>
          <ActivityPanel snap={snap} joinerIds={[me.id]} limit={8} />
        </div>
      </div>
      <DocViewer doc={snap.documents.find((d) => d.id === docId) ?? null} onClose={() => setDocId(null)} />
    </div>
  );
}

function AllTasks({ snap, tasks, meId, onOpenDoc }: { snap: Snapshot; tasks: Task[]; meId: string; onOpenDoc: (id: string) => void }) {
  const me = snap.employees.find((e) => e.id === meId)!;
  return (
    <div className="space-y-4">
      {(["pre", "onboarding", "post"] as Phase[]).map((p) => (
        <div key={p}>
          <div className="label mb-2">{PHASE_LABEL[p]}</div>
          <ul className="space-y-2">
            {tasks.filter((t) => t.phase === p).map((t) => (
              <TaskRow key={t.id} task={t} snap={snap} me={me} onOpenDoc={onOpenDoc} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const START = -14;
const END = 95;

/** Horizontal journey line from Day −14 to Day 95 with phase bands, a today marker and one dot per task. */
function Timeline({ tasks, joining, today }: { tasks: Task[]; joining: string; today: string }) {
  const span = END - START;
  const x = (day: number) => `${((Math.min(END, Math.max(START, day)) - START) / span) * 100}%`;
  const todayDay = diffDays(joining, today);
  const bands = [
    { from: START, to: 0, label: "Pre-joining" },
    { from: 0, to: 30, label: "Onboarding · Day 1–30" },
    { from: 30, to: END, label: "Post-onboarding · Day 30–90" },
  ];
  // Stack dots that fall on the same day.
  const lanes = new Map<number, number>();
  return (
    <div className="overflow-x-auto pb-1">
      <div className="relative h-32 min-w-[640px]">
        {bands.map((b, i) => (
          <div key={b.label} className={`absolute top-0 bottom-6 border-l border-line ${i % 2 ? "bg-surface-2/60" : ""}`} style={{ left: x(b.from), width: `calc(${x(b.to)} - ${x(b.from)})` }}>
            <span className="absolute left-2 top-1.5 text-[10px] font-medium uppercase tracking-wider text-fg-3">{b.label}</span>
          </div>
        ))}
        {tasks.map((t) => {
          const day = diffDays(joining, t.due_date);
          const lane = lanes.get(day) ?? 0;
          lanes.set(day, lane + 1);
          const color = t.status === "completed" ? "bg-ok" : isOverdue(t, today) ? "bg-bad" : t.status === "in_progress" ? "bg-accent" : "bg-fg-3/40 border border-fg-3";
          return (
            <span
              key={t.id}
              title={`${t.title} — due Day ${day} (${t.status.replace("_", " ")})`}
              className={`absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full ${color}`}
              style={{ left: x(day), bottom: `${32 + lane * 12}px` }}
            />
          );
        })}
        {todayDay >= START && todayDay <= END && (
          <div className="absolute top-0 bottom-4 w-px bg-accent" style={{ left: x(todayDay) }}>
            <span className="absolute -bottom-4 -translate-x-1/2 whitespace-nowrap rounded bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">Today · Day {todayDay}</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex justify-between text-[10px] text-fg-3">
          {[-14, 0, 30, 60, 90].map((d) => (
            <span key={d} className="absolute -translate-x-1/2" style={{ left: x(d) }}>
              {d === 0 ? "Day 0" : `${d > 0 ? "" : "−"}${Math.abs(d)}`}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-6 flex flex-wrap gap-3 text-[11px] text-fg-3">
        <Legend cls="bg-ok" label="Completed" />
        <Legend cls="bg-accent" label="In progress" />
        <Legend cls="bg-bad" label="Overdue" />
        <Legend cls="border border-fg-3 bg-fg-3/40" label="Not started" />
      </div>
    </div>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${cls}`} /> {label}
    </span>
  );
}
