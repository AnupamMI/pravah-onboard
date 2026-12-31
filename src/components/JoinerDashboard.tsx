"use client";
import { MeetingsSection } from "./Meetings";
import { BookOpen, CalendarRange, ClipboardList, FileText, MessageSquareText, Search, Sparkles, Target, Users } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { formatDate } from "@/lib/dates";
import { byUrgency, dueSoon, outcomeProgress, thisWeek } from "@/lib/rules";
import type { DocumentRow, Employee, Snapshot, Task } from "@/lib/types";
import { isQuiz, materialDocs, minReadSeconds } from "@/lib/verification";
import { joinerSummary, PHASE_LABEL, type JoinerSummary } from "@/lib/views";
import { exitOf } from "@/lib/exits";
import { AppShell } from "./AppShell";
import { OPEN_ASSISTANT } from "./AssistantButton";
import { useJoinerSection } from "./HrNav";
import { JourneyViews } from "./JourneyMap";
import { NextObjectiveCard } from "./NextObjective";
import { OneSection } from "./SectionSidebar";
import { joinerNavFor } from "@/lib/joinerNav";
import { ExitedJoinerView } from "./ExitFlow";
import { StatusDonut } from "./charts";
import { Gantt } from "./Gantt";
import { AnonCard } from "./AnonQuestions";
import { SinceLastVisit } from "./PageNav";
import { PulseCard } from "./Pulse";
import { Day1Readiness } from "./Readiness";
import { RelocationCard } from "./Arrival";
import { MyPrejoinDocs } from "./Prejoin";
import { JoinerCircle } from "./Circle";
import { ARRIVAL } from "@/lib/arrival";
import { CheckpointCards, ExpectationsCard, MyExpectations } from "./Checkins";
import { TodaysLearning } from "./Paced";
import { PodCard } from "./Pods";
import { ActivityPanel, DocViewer, FeedbackList, type ReadStats } from "./shared";
import { TaskList } from "./TaskList";
import { RecommendedCard } from "./Recommended";
import { MyRoleLearning } from "./PastCohort";
import { BusinessOverview } from "./BusinessOverview";
import { MorningBrief, SkipLevelNote } from "./Briefs";
import { CohortAsk } from "./CohortQuestions";
import { MyPrejoinPack } from "./PrejoinPack";
import { FirstNinetyDays } from "./FirstNinetyDays";
import { InfoButton, Tip, TipBody } from "./Tip";
import { Bar, Metric, MetricStrip, PageHeader, PersonRow, Section } from "./ui";

export function JoinerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "joiner");
  return <AppShell me={me}>{snap && me && (exitOf(snap, me.id) ? <ExitedJoinerView snap={snap} me={me} /> : <JoinerView snap={snap} me={me} />)}</AppShell>;
}

function JoinerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const s = joinerSummary(snap, me);
  const nav = joinerNavFor(snap, me);
  const section = useJoinerSection(snap, me);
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
        highlight={me.name.split(" ")[0]}
        subtitle={`${me.designation} · joined ${formatDate(me.joining_date!)} · ${s.phase === "done" ? "journey complete" : PHASE_LABEL[s.phase].toLowerCase()}`}
      />
      {/* One view at a time, chosen in the left menu (src/lib/joinerNav.ts); every card stays on the page, so switching
          is instant and nothing reloads. */}
      <OneSection cfg={nav} section={section}>
        {/* ── Home › Your first 90 days */}
        <NextObjectiveCard snap={snap} me={me} s={s} onOpenDoc={openDoc} />
        <div id="since-last-visit">
          <SinceLastVisit snap={snap} me={me} joinerIds={[me.id]} />
        </div>
        <FirstNinetyDays snap={snap} me={me} onOpenDoc={openDoc} only="map" />

        {/* ── Home › Today */}
        <div id="today" className="card flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[22px] leading-[28px] font-bold" tabIndex={-1}>
              Today
            </h2>
            <p className="mt-1 text-fg-2">Today&apos;s learning and this week&apos;s tasks. Your morning brief puts your day in one short note.</p>
          </div>
          <MorningBrief me={me} />
        </div>
        {s.day <= 0 && <Day1Readiness snap={snap} me={me} />}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
          <div className="lg:col-span-2">
            <TodaysLearning snap={snap} me={me} onOpen={openDoc} />
          </div>
          <PodCard snap={snap} me={me} />
        </div>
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

        {/* ── Home › Recommended, Relocation kit */}
        {s.day > 0 && <RecommendedCard snap={snap} me={me} onOpen={openDoc} />}
        {s.day <= ARRIVAL.FIRST_DAYS && <RelocationCard me={me} day={s.day} />}

        {/* ── Learn */}
        {s.day > 0 && <MyRoleLearning snap={snap} me={me} onOpenDoc={openDoc} />}
        {s.day > 0 && <BusinessOverview snap={snap} me={me} joinerCard />}
        <Section title="Your 90-day journey" subtitle="Your plan as a table, and every step on a timeline" icon={CalendarRange} info="journey">
          <JourneyViews snap={snap} joiner={me} viewer={me} onOpenDoc={openDoc} only="table" />
          <div className="mt-8">
            <div className="label mb-3">Timeline</div>
            <Gantt snap={snap} tasks={s.tasks} joining={me.joining_date!} />
          </div>
        </Section>

        {/* ── People (Your people is above, beside This week) */}
        <div id="skip-level-note">
          <SkipLevelNote me={me} />
        </div>
        <JoinerCircle snap={snap} me={me} />
        <MeetingsSection snap={snap} me={me} mode="joiner" />
        <CohortAsk snap={snap} me={me} />

        {/* ── Your voice */}
        {s.day > 0 && <PulseCard snap={snap} me={me} />}
        <ExpectationsCard snap={snap} me={me} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
          <Section title="Feedback & surveys" subtitle="Tell us how it's going — Week 1, Days 30, 60, 90" icon={MessageSquareText} info="surveys">
            <CheckpointCards snap={snap} me={me} />
            <div className="mt-4">
              <MyExpectations snap={snap} me={me} />
            </div>
            <div className="mt-6">
              <div className="label mb-3">Feedback you received</div>
              <FeedbackList snap={snap} ids={[me.id]} kinds={["manager_note", "buddy_note"]} limit={2} />
            </div>
          </Section>
          <Section title="Documents & learning" subtitle="Joining guides, policies and your learning path, in one place" icon={BookOpen} info="documents">
            <Documents snap={snap} s={s} onOpen={openDoc} />
          </Section>
        </div>
        <AnonCard snap={snap} me={me} />
        <AskPravahCard />

        {/* ── Progress */}
        <div id="progress-numbers">
          <MetricStrip>
            <Metric label="Journey day" value={s.day < 0 ? -s.day : s.day} unit={s.day < 0 ? "days to go" : "of 90"} sub={s.day < 0 ? "until your first day" : `joined ${formatDate(me.joining_date!)}`} />
            <Metric label="Progress" value={s.progress} unit="%" sub={`expected by today: ${s.expected}%`} info="progress" />
            <Metric label="Due this week" value={dueThisWeek} unit={dueThisWeek === 1 ? "task" : "tasks"} sub="next 7 days, not yet late" info="due_this_week" />
            <Metric label="Overdue" value={s.overdue.length} unit={s.overdue.length === 1 ? "task" : "tasks"} sub={`${s.overdueMandatory.length} mandatory`} info="overdue" tone={s.overdue.length ? "bad" : undefined} />
          </MetricStrip>
        </div>
        <Section title="Progress & outcomes" subtitle="How far you are, and what you're building towards by Day 90" icon={Target} info="outcomes">
          <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-[auto_1fr]">
            <div className="flex justify-center">
              <StatusDonut tasks={s.tasks} today={snap.today} progress={s.progress} size={184} />
            </div>
            <Outcomes s={s} />
          </div>
        </Section>
        <MyPrejoinPack snap={snap} me={me} />
        {s.day <= 30 && <MyPrejoinDocs snap={snap} me={me} />}
        <ActivityPanel snap={snap} me={me} />

        {/* Calm empty states for views whose card has nothing to show yet (shown only when the card isn't there). */}
        <ViewEmpty id="your-pod" title="Your pod">You&apos;re not in a pod yet — pods group joiners who start the same week.</ViewEmpty>
        <ViewEmpty id="from-your-pre-joining-pack" title="From your pre-joining pack">Your welcome email and the KRAs you agree with your manager appear here once they&apos;re sent and approved.</ViewEmpty>
        <ViewEmpty id="questions-for-the-ceo" title="Questions for the CEO">The question box opens before your Week-4 cohort session.</ViewEmpty>
        <ViewEmpty id="functional-business-overview" title="Functional Business Overview">Nothing to read here yet.</ViewEmpty>
        <ViewEmpty id="recommended-for-you" title="Recommended for you">No recommendations right now — you&apos;re on track.</ViewEmpty>
        <ViewEmpty id="learn-your-role" title="Learn your role">Your learning plan appears here once it&apos;s ready.</ViewEmpty>
      </OneSection>
      <DocViewer doc={openDocRow} onClose={closeDoc} reading={reading} department={me.department} />
    </div>
  );
}

/** Shown only while its view's card renders nothing (src/lib/sectionNav.ts › oneSectionCss). */
function ViewEmpty({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div className="card" data-with={id} data-fallback={id}>
      <h2 className="font-display text-[19px] leading-[26px] font-bold">{title}</h2>
      <p className="mt-1 text-fg-2">{children}</p>
    </div>
  );
}

/** Your voice › Ask Pravah: the assistant (the round button in the corner), explained, with a button that opens it. */
function AskPravahCard() {
  return (
    <Section title="Ask Pravah" subtitle="Your onboarding assistant — answers from AceVector's documents and your plan" icon={Sparkles}>
      <div className="flex flex-wrap items-center gap-4">
        <ul className="min-w-0 flex-1 list-disc space-y-1 pl-5 text-fg-2">
          <li>Ask about policies, your tasks, meetings or who to talk to.</li>
          <li>Every answer cites its source; it only sees your own plan.</li>
          <li>If the AI is offline, the documents still answer.</li>
        </ul>
        <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => window.dispatchEvent(new Event(OPEN_ASSISTANT))}>
          <Sparkles className="h-4 w-4" aria-hidden /> Ask Pravah
        </button>
      </div>
    </Section>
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
