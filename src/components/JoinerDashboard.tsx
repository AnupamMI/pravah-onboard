"use client";
import { BookOpen, CalendarRange, CheckCircle2, ClipboardList, FileText, Lock, MessageSquareText, Search, Target, Users } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { diffDays, formatDate } from "@/lib/dates";
import { byUrgency, dueSoon, outcomeProgress, SURVEY_ACTIVITY, surveyOpen, thisWeek } from "@/lib/rules";
import type { DocumentRow, Employee, Snapshot, Task } from "@/lib/types";
import { isQuiz, materialDocs, minReadSeconds } from "@/lib/verification";
import { joinerSummary, PHASE_LABEL, type JoinerSummary } from "@/lib/views";
import { AppShell } from "./AppShell";
import { StatusDonut } from "./charts";
import { Gantt } from "./Gantt";
import { AnonCard } from "./AnonQuestions";
import { SinceLastVisit } from "./PageNav";
import { PulseCard } from "./Pulse";
import { Day1Readiness } from "./Readiness";
import { ActivityPanel, DocViewer, FeedbackForm, FeedbackList, type ReadStats } from "./shared";
import { TaskList } from "./TaskList";
import { InfoButton, Tip, TipBody } from "./Tip";
import { Bar, Metric, MetricStrip, PageHeader, PersonRow, Section } from "./ui";

export function JoinerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "joiner");
  return <AppShell me={me}>{snap && me && <JoinerView snap={snap} me={me} />}</AppShell>;
}

function JoinerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const s = joinerSummary(snap, me);
  const { post } = useData();
  const [docId, setDocId] = useState<string | null>(null);
  // Opening a document is evidence: it moves a knowledge-check task to In progress; closing it records the visible
  // reading time and whether the end was reached (the reading gate in front of the knowledge check).
  const openDoc = (id: string) => {
    setDocId(id);
    post("/api/docs/open", { actorId: me.id, docId: id }).catch(() => undefined);
  };
  const closeDoc = (stats: ReadStats) => {
    if (docId && (stats.seconds || stats.reachedEnd)) post("/api/docs/open", { actorId: me.id, docId, seconds: stats.seconds, reachedEnd: stats.reachedEnd }).catch(() => undefined);
    setDocId(null);
  };
  const openDocRow = snap.documents.find((d) => d.id === docId) ?? null;
  const reading = openDocRow ? readingFor(s.tasks, openDocRow, snap) : undefined;
  const week = thisWeek(s.tasks, snap.today).sort(byUrgency(snap.today));
  const dueThisWeek = dueSoon(s.tasks, snap.today).length;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={`New joiner · ${me.department}`}
        title={`Hi ${me.name.split(" ")[0]}`}
        subtitle={`${me.designation} · joined ${formatDate(me.joining_date!)} · ${s.phase === "done" ? "journey complete" : PHASE_LABEL[s.phase].toLowerCase()}`}
      />
      <SinceLastVisit snap={snap} me={me} joinerIds={[me.id]} />
      {s.day <= 0 && <Day1Readiness snap={snap} me={me} />}
      {s.day > 0 && <PulseCard snap={snap} me={me} />}

      <MetricStrip>
        <Metric label="Journey day" value={s.day < 0 ? -s.day : s.day} unit={s.day < 0 ? "days to go" : "of 90"} sub={s.day < 0 ? "until your first day" : `joined ${formatDate(me.joining_date!)}`} />
        <Metric label="Progress" value={s.progress} unit="%" sub={`expected by today: ${s.expected}%`} info="progress" />
        <Metric label="Due this week" value={dueThisWeek} unit={dueThisWeek === 1 ? "task" : "tasks"} sub="next 7 days, not yet late" info="due_this_week" />
        <Metric label="Overdue" value={s.overdue.length} unit={s.overdue.length === 1 ? "task" : "tasks"} sub={`${s.overdueMandatory.length} mandatory`} info="overdue" tone={s.overdue.length ? "bad" : undefined} />
      </MetricStrip>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        <Section title="This week" subtitle="What to do next — the most urgent first" icon={ClipboardList} info="this_week" className="lg:col-span-2">
          <TaskList tasks={week} snap={snap} me={me} onOpenDoc={openDoc} limit={3} emptyTitle="Nothing due this week" emptyText="No tasks start or fall due in the next 7 days, and nothing is late." />
        </Section>
        <Section title="Your people" subtitle="Who to ask, and for what" icon={Users} info="people">
          <div className="divide-y-[1.5px] divide-line">
            <PersonRow person={s.manager} role="Manager · goals & feedback" />
            <PersonRow person={s.buddy} role="Buddy · how things really work" />
            <PersonRow person={snap.employees.find((e) => e.role === "hr") ?? null} role="People Partner · policies & help" />
          </div>
        </Section>
      </div>

      <Section title="Your 90-day journey" subtitle="Every activity from pre-joining to Day 90, by phase — hover or tap for details" icon={CalendarRange} info="journey">
        <Gantt snap={snap} tasks={s.tasks} joining={me.joining_date!} />
      </Section>

      <Section title="Progress & outcomes" subtitle="How far you are, and what you're building towards by Day 90" icon={Target} info="outcomes">
        <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-[auto_1fr]">
          <div className="flex justify-center">
            <StatusDonut tasks={s.tasks} today={snap.today} progress={s.progress} size={184} />
          </div>
          <Outcomes s={s} />
        </div>
      </Section>

      <AnonCard snap={snap} me={me} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
        <Section title="Feedback & surveys" subtitle="Tell us how it's going; see what your manager and buddy said" icon={MessageSquareText} info="surveys">
          <Surveys snap={snap} s={s} />
          <div className="mt-6">
            <div className="label mb-3">Feedback you received</div>
            <FeedbackList snap={snap} ids={[me.id]} kinds={["manager_note", "buddy_note"]} limit={2} />
          </div>
        </Section>
        <Section title="Documents & learning" subtitle="Joining guides, policies and your learning path, in one place" icon={BookOpen} info="documents">
          <Documents snap={snap} s={s} onOpen={openDoc} />
        </Section>
      </div>

      <ActivityPanel snap={snap} joinerIds={[me.id]} />
      <DocViewer doc={openDocRow} onClose={closeDoc} reading={reading} />
    </div>
  );
}

/** Reading progress for a document an open knowledge check depends on (best of the tasks that link it). */
function readingFor(tasks: Task[], doc: DocumentRow, snap: Snapshot): { seconds: number; need: number; end: boolean } | undefined {
  const linked = tasks.filter((t) => isQuiz(t.verify) && t.status !== "completed" && materialDocs(t, snap.activities).includes(doc.id));
  if (!linked.length) return undefined;
  const p = linked.map((t) => t.read_progress?.[doc.id] ?? { s: 0, end: false });
  return { seconds: Math.max(...p.map((x) => x.s)), need: minReadSeconds(doc), end: p.some((x) => x.end) };
}

function Outcomes({ s }: { s: JoinerSummary }) {
  return (
    <ul className="space-y-5">
      {outcomeProgress(s.tasks).map((o) => {
        const feeding = s.tasks.filter((t) => t.tags.includes(o.tag));
        const done = feeding.filter((t) => t.status === "completed").length;
        return (
          <li key={o.tag}>
            <Tip
              content={
                <TipBody title={`${o.label}: ${o.pct}%`} lines={[`${done} of ${feeding.length} activities done`, `Fed by: ${feeding.map((t) => t.title).slice(0, 4).join(", ")}${feeding.length > 4 ? "…" : ""}`]} />
              }
            >
              <button type="button" className="block w-full rounded-[8px] text-left">
                <span className="mb-1.5 flex items-baseline justify-between">
                  <span className="font-semibold">{o.label}</span>
                  <span className="num">{o.pct}%</span>
                </span>
                <Bar pct={o.pct} label={o.label} />
              </button>
            </Tip>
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
    return { kind, task, answer, state, title: kind === "day30_survey" ? "30-Day Survey" : "90-Day Survey" };
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.kind} className={`panel p-4 ${c.state === "open" ? "border-2 border-edge bg-accent-soft" : ""}`}>
            <div className="flex items-center gap-2 font-semibold">
              {c.state === "done" ? <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden /> : c.state === "locked" ? <Lock className="h-4 w-4 text-fg-2" aria-hidden /> : <FileText className="h-4 w-4 text-accent-text" aria-hidden />}
              {c.title}
            </div>
            <p className="meta mt-1">
              {c.state === "done" && (c.answer ? `Submitted — you rated it ${c.answer.rating}/5` : "Submitted")}
              {c.state === "locked" && c.task && `Locked until ${formatDate(c.task.start_date)} (in ${diffDays(snap.today, c.task.start_date)} days)`}
              {c.state === "open" && c.task && `Open now — please answer by ${formatDate(c.task.due_date)}`}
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
        <div className="panel p-4">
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
  const linkedFrom = (docId: string) =>
    s.tasks.filter((t) => snap.activities.find((a) => a.id === t.activity_id)?.resources.some((r) => r.doc_id === docId)).map((t) => t.title);
  const nothing = groups.every(([, docs]) => docs.filter(match).length === 0);

  return (
    <div className="space-y-5">
      <label className="relative block">
        <span className="sr-only">Search documents</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-2" aria-hidden />
        <input className="input pl-9" placeholder="Search policies, guides, learning…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {groups.map(([label, docs]) => {
        const shown = docs.filter(match);
        if (shown.length === 0) return null;
        return (
          <div key={label}>
            <div className="mb-2 flex items-center gap-1">
              <span className="label">{label}</span>
              <span className="meta num">· {shown.length}</span>
            </div>
            <ul className="overflow-hidden rounded-[10px] border-2 border-edge">
              {shown.map((d) => {
                const from = linkedFrom(d.id);
                return (
                  <li key={d.id} className="border-t-[1.5px] border-line first:border-t-0">
                    <button type="button" onClick={() => onOpen(d.id)} className="flex w-full items-start gap-3 bg-surface px-3 py-2.5 text-left transition-colors hover:bg-raised">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
                      <span className="min-w-0">
                        <span className="block font-semibold">{d.title}</span>
                        {from.length > 0 && <span className="meta block truncate">For: {from.join(", ")}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {nothing && (
        <div className="rounded-[10px] border-2 border-dashed border-line px-4 py-6 text-center">
          <div className="font-semibold">No documents match “{q}”</div>
          <p className="meta mt-1">Try a shorter word, or ask your People Partner. <InfoButton k="documents" /></p>
        </div>
      )}
    </div>
  );
}
