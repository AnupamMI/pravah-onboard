"use client";
import { CheckCircle2, FileText, Lock, Search } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays, formatDate } from "@/lib/dates";
import { byUrgency, outcomeProgress, SURVEY_ACTIVITY, surveyOpen, thisWeek } from "@/lib/rules";
import type { DocumentRow, Employee, Snapshot } from "@/lib/types";
import { joinerSummary, PHASE_LABEL, type JoinerSummary } from "@/lib/views";
import { AppShell } from "./AppShell";
import { StatusDonut } from "./charts";
import { Gantt } from "./Gantt";
import { Hover, HoverBody } from "./Hover";
import { ActivityPanel, DocViewer, FeedbackForm, FeedbackList } from "./shared";
import { TaskList } from "./TaskList";
import { Bar, PersonRow, Section } from "./ui";

export function JoinerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "joiner");
  return <AppShell me={me}>{snap && me && <JoinerView snap={snap} me={me} />}</AppShell>;
}

function JoinerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const s = joinerSummary(snap, me);
  const [docId, setDocId] = useState<string | null>(null);
  const week = thisWeek(s.tasks, snap.today).sort(byUrgency(snap.today));
  const dayLabel = s.day < 0 ? `${-s.day} days until you join` : `Day ${s.day} of 90`;

  return (
    <div className="space-y-6">
      <header>
        <p className="label">New joiner · {me.department}</p>
        <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">Hi {me.name.split(" ")[0]} — {dayLabel}</h1>
        <p className="mt-1 text-sm text-fg-2">
          {me.designation} · joined {formatDate(me.joining_date!)} · {s.phase === "done" ? "Journey complete" : PHASE_LABEL[s.phase]}
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Section title="Progress" hint={`Expected by today: ${s.expected}%`}>
          <div className="flex justify-center">
            <StatusDonut tasks={s.tasks} today={snap.today} progress={s.progress} />
          </div>
        </Section>
        <Section title="By Day 90" hint="Each outcome is fed by the activities tagged with it">
          <Outcomes s={s} />
        </Section>
        <Section title="Your people" className="md:col-span-2 lg:col-span-1">
          <div className="divide-y divide-line">
            <PersonRow person={s.manager} role="Manager" />
            <PersonRow person={s.buddy} role="Buddy" />
            <PersonRow person={snap.employees.find((e) => e.role === "hr") ?? null} role="People Partner" />
          </div>
        </Section>
      </div>

      <Section title="Your 90-day journey" hint="One bar per activity on a week axis. Hover or tap a bar for details.">
        <Gantt snap={snap} tasks={s.tasks} joining={me.joining_date!} />
      </Section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Section title="This week" hint="Due in the next 7 days plus anything overdue. Tap a task to update it — your manager and HR see it instantly.">
            <TaskList tasks={week} snap={snap} me={me} onOpenDoc={setDocId} limit={5} empty="Nothing due this week. Enjoy it." />
          </Section>
          <Section title="Feedback & surveys" hint="Your surveys open when they're due. Notes from your manager and buddy appear here too.">
            <Surveys snap={snap} s={s} />
            <div className="mt-6">
              <div className="label mb-3">Feedback you received</div>
              <FeedbackList snap={snap} ids={[me.id]} kinds={["manager_note", "buddy_note"]} limit={3} />
            </div>
          </Section>
        </div>
        <div className="min-w-0 space-y-6">
          <Section title="Documents & learning" hint="Joining documents, policies and learning resources">
            <Documents snap={snap} s={s} onOpen={setDocId} />
          </Section>
          <ActivityPanel snap={snap} joinerIds={[me.id]} />
        </div>
      </div>
      <DocViewer doc={snap.documents.find((d) => d.id === docId) ?? null} onClose={() => setDocId(null)} />
    </div>
  );
}

function Outcomes({ s }: { s: JoinerSummary }) {
  return (
    <ul className="space-y-4">
      {outcomeProgress(s.tasks).map((o) => {
        const feeding = s.tasks.filter((t) => t.tags.includes(o.tag));
        return (
          <li key={o.tag}>
            <Hover
              as="div"
              className="block rounded-lg"
              width={280}
              content={
                <HoverBody title={`${o.label}: ${o.pct}%`}>
                  <ul className="space-y-0.5">
                    {feeding.map((t) => (
                      <li key={t.id} className="flex justify-between gap-2">
                        <span className="truncate">{t.title}</span>
                        <span className={t.status === "completed" ? "text-ok" : "text-fg-3"}>{t.status === "completed" ? "✓" : t.status === "in_progress" ? "½" : "–"}</span>
                      </li>
                    ))}
                  </ul>
                </HoverBody>
              }
            >
              <div className="mb-1.5 flex justify-between text-sm">
                <span className="font-medium">{o.label}</span>
                <span className="text-fg-2">{o.pct}%</span>
              </div>
              <Bar pct={o.pct} color="var(--ok)" label={o.label} />
            </Hover>
          </li>
        );
      })}
    </ul>
  );
}

function Surveys({ snap, s }: { snap: Snapshot; s: JoinerSummary }) {
  const [openForm, setOpenForm] = useState<string | null>(null);
  const cards = (["day30_survey", "day90_survey"] as const).map((kind) => {
    const task = s.tasks.find((t) => t.id.endsWith(`__${SURVEY_ACTIVITY[kind]}`));
    const answer = s.feedback.find((f) => f.kind === kind);
    const open = surveyOpen(kind, s.tasks, snap.today);
    const state = answer || task?.status === "completed" ? "done" : open ? "open" : "locked";
    return { kind, task, answer, state, title: kind === "day30_survey" ? "30-Day Experience Survey" : "90-Day Experience Survey" };
  });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.kind} className={`rounded-xl p-4 ${c.state === "open" ? "bg-accent-soft" : "bg-surface-2"}`}>
            <div className="flex items-center gap-2 text-sm font-medium">
              {c.state === "done" ? <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden /> : c.state === "locked" ? <Lock className="h-4 w-4 text-fg-3" aria-hidden /> : <FileText className="h-4 w-4 text-accent-text" aria-hidden />}
              {c.title}
            </div>
            <p className="mt-1 text-xs text-fg-3">
              {c.state === "done" && (c.answer ? `Submitted · you rated ${c.answer.rating}/5` : "Submitted")}
              {c.state === "locked" && c.task && `Opens ${formatDate(c.task.start_date)} (in ${diffDays(snap.today, c.task.start_date)} days)`}
              {c.state === "open" && c.task && `Open now · due ${formatDate(c.task.due_date)}`}
            </p>
            {c.state === "open" && openForm !== c.kind && (
              <button type="button" className="btn-primary mt-3" onClick={() => setOpenForm(c.kind)}>
                Take the survey
              </button>
            )}
          </div>
        ))}
      </div>
      {openForm && (
        <div className="rounded-xl bg-surface-2 p-4">
          <FeedbackForm me={s.joiner} joiner={s.joiner} kind={openForm as "day30_survey"} title="How is your onboarding going?" hint="Your answers go to your manager and People Partner." onDone={() => setOpenForm(null)} />
        </div>
      )}
    </div>
  );
}

function Documents({ snap, s, onOpen }: { snap: Snapshot; s: JoinerSummary; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const mine = snap.documents.filter((d) => !d.department || d.department === s.joiner.department);
  const match = (d: DocumentRow) => !q.trim() || `${d.title} ${d.body}`.toLowerCase().includes(q.trim().toLowerCase());
  const groups: [string, DocumentRow[]][] = [
    ["Joining documents", mine.filter((d) => d.kind === "joining_doc")],
    ["Policies", mine.filter((d) => d.kind === "policy")],
    ["Learning", mine.filter((d) => d.kind === "learning")],
  ];
  // Which of my activities link to each doc
  const linkedFrom = (docId: string) =>
    s.tasks.filter((t) => snap.activities.find((a) => a.id === t.activity_id)?.resources.some((r) => r.doc_id === docId)).map((t) => t.title);

  return (
    <div className="space-y-4">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" aria-hidden />
        <input className="input pl-9" placeholder="Search policies, guides, learning…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search documents" />
      </label>
      {groups.map(([label, docs]) => {
        const shown = docs.filter(match);
        if (shown.length === 0) return null;
        return (
          <div key={label}>
            <div className="label mb-1.5">{label}</div>
            <ul>
              {shown.map((d) => {
                const from = linkedFrom(d.id);
                return (
                  <li key={d.id}>
                    <button type="button" onClick={() => onOpen(d.id)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-surface-2">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{d.title}</span>
                        {from.length > 0 && <span className="block truncate text-xs text-fg-3">For: {from.join(", ")}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {groups.every(([, docs]) => docs.filter(match).length === 0) && <p className="text-sm text-fg-3">No documents match “{q}”.</p>}
    </div>
  );
}
