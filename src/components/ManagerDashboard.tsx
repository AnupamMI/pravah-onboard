"use client";
import { Flag, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import { whoNeedsAttention } from "@/lib/attention";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { HEALTH } from "@/lib/health";
import { overdueTrend } from "@/lib/rules";
import type { Employee, Snapshot, Task, TaskStatus } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { AppShell } from "./AppShell";
import { OverdueTrend } from "./charts";
import { Hover, HoverBody } from "./Hover";
import { ActivityPanel, FeedbackForm, FeedbackList } from "./shared";
import { dueText, GroupedPending } from "./TaskList";
import { Avatar, Bar, Empty, HealthBadge, Modal, Section, StatusChip, Tag } from "./ui";

export function ManagerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "manager");
  return <AppShell me={me}>{snap && me && <ManagerView snap={snap} me={me} />}</AppShell>;
}

function ManagerView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const mine = joinersOf(snap, (j) => j.manager_id === me.id);
  const [feedbackFor, setFeedbackFor] = useState<Employee | null>(null);
  const ids = mine.map((m) => m.joiner.id);
  const attention = whoNeedsAttention(mine);
  const overdueCount = mine.reduce((n, s) => n + s.overdue.length, 0);

  return (
    <div className="space-y-6">
      <header>
        <p className="label">Hiring manager · {me.department}</p>
        <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">{me.name.split(" ")[0]}&apos;s joiners</h1>
        <p className="mt-1 text-sm text-fg-2">
          {mine.length} onboarding · {overdueCount} overdue item{overdueCount === 1 ? "" : "s"} · {attention.length} need{attention.length === 1 ? "s" : ""} attention
        </p>
      </header>

      {mine.length === 0 ? (
        <Empty>No joiners report to you right now.</Empty>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {mine.map((s) => (
            <JoinerCard key={s.joiner.id} s={s} today={snap.today} onFeedback={() => setFeedbackFor(s.joiner)} />
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Section title="Who needs attention" hint="From the health signals, worst first, with 1–2 concrete actions each" className="lg:col-span-2">
          {attention.length === 0 ? (
            <Empty>Everyone is on track.</Empty>
          ) : (
            <ul className="space-y-5">
              {attention.map((a) => (
                <li key={a.joiner.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Avatar person={a.joiner} size={28} />
                    <span className="text-sm font-semibold">{a.joiner.name}</span>
                    <HealthBadge health={a.health} name={a.joiner.name} />
                  </div>
                  <p className="mt-1.5 text-sm text-fg-2">Why: {a.reason}.</p>
                  <ul className="mt-1.5 space-y-1">
                    {a.actions.map((x) => (
                      <li key={x} className="flex gap-2 text-sm">
                        <span className="text-accent-text">→</span>
                        {x}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Team overdue trend">
          <OverdueTrend data={overdueTrend(mine.flatMap((s) => s.tasks), snap.today)} height={200} />
        </Section>
      </div>

      <section aria-label="My responsibilities">
        <h2 className="mb-1 text-[15px] font-semibold">My responsibilities</h2>
        <p className="mb-4 text-xs text-fg-3">The four things only you can do for each joiner. One click moves a task to its next step.</p>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {mine.map((s) => (
            <Responsibilities key={s.joiner.id} s={s} snap={snap} me={me} onFeedback={() => setFeedbackFor(s.joiner)} />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Section title="Pending & overdue" hint="Top 3 most urgent per joiner. Tap a row to see details and update it." className="lg:col-span-2">
          <GroupedPending snap={snap} me={me} groups={mine.map((s) => ({ joiner: s.joiner, health: s.health, tasks: s.tasks.filter((t) => t.status !== "completed" && diffDays(snap.today, t.due_date) <= 7) }))} />
        </Section>
        <div className="min-w-0 space-y-6">
          <Section title="Recent feedback">
            <FeedbackList snap={snap} ids={ids} limit={3} />
          </Section>
          <ActivityPanel snap={snap} joinerIds={ids} />
        </div>
      </div>

      {feedbackFor && (
        <Modal title={`Feedback for ${feedbackFor.name}`} onClose={() => setFeedbackFor(null)}>
          <FeedbackForm me={me} joiner={feedbackFor} kind="manager_note" title="Manager note" hint="Visible live on the joiner's and HR's dashboards. Feeds the health score." onDone={() => setTimeout(() => setFeedbackFor(null), 600)} />
        </Modal>
      )}
    </div>
  );
}

function JoinerCard({ s, today, onFeedback }: { s: JoinerSummary; today: string; onFeedback: () => void }) {
  const m = s.nextMilestone;
  return (
    <div className="card flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Avatar person={s.joiner} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{s.joiner.name}</div>
          <div className="truncate text-xs text-fg-3">Day {s.day} · {s.joiner.designation}</div>
        </div>
        <HealthBadge health={s.health} name={s.joiner.name} />
      </div>
      <Hover
        as="div"
        className="block rounded-lg"
        content={<HoverBody title={`Progress ${s.progress}%`} rows={[["Expected by today", `${s.expected}%`], ["Overdue", `${s.overdue.length} (${s.overdueMandatory.length} mandatory)`], ["Done", `${s.tasks.filter((t) => t.status === "completed").length} of ${s.tasks.length}`]]} />}
      >
        <div className="mb-1.5 flex items-baseline justify-between text-sm">
          <span className="text-fg-2">Progress</span>
          <span className="font-semibold">{s.progress}%</span>
        </div>
        <Bar pct={s.progress} color={s.progress < s.expected - 15 ? "var(--bad)" : "var(--accent)"} label={`${s.joiner.name} progress`} />
      </Hover>
      <div className="flex flex-wrap gap-1.5">
        {s.overdue.length > 0 ? <Tag tone="bad">{s.overdue.length} overdue</Tag> : <Tag tone="ok">Nothing overdue</Tag>}
        {m && (
          <span className="inline-flex items-center gap-1 text-xs text-fg-2">
            <Flag className="h-3 w-3 text-accent-text" aria-hidden />
            {m.title.split(",")[0].replace(" with People Partner", "")} · {diffDays(today, m.due_date) >= 0 ? `in ${diffDays(today, m.due_date)}d` : `${-diffDays(today, m.due_date)}d late`}
          </span>
        )}
      </div>
      <button type="button" className="btn mt-auto w-full" onClick={onFeedback}>
        <MessageSquarePlus className="h-4 w-4" aria-hidden /> Add feedback
      </button>
    </div>
  );
}

const NEXT: Record<TaskStatus, { to: TaskStatus; label: string }> = {
  not_started: { to: "in_progress", label: "Start" },
  in_progress: { to: "completed", label: "Mark done" },
  completed: { to: "in_progress", label: "Reopen" },
};

function Responsibilities({ s, snap, me, onFeedback }: { s: JoinerSummary; snap: Snapshot; me: Employee; onFeedback: () => void }) {
  const { post } = useData();
  const find = (key: string) => s.tasks.find((t) => t.id.endsWith(`__${key}`));
  const rows: { label: string; task?: Task }[] = [
    { label: "Goal setting (KRA)", task: find("kra") },
    { label: "Buddy coordination", task: find("mgr_buddy_calls") },
    { label: "Role shadowing", task: find("role_shadowing") },
  ];
  const note = s.feedback.find((f) => f.kind === "manager_note");
  const feedbackDue = s.joiner.joining_date ? formatDate(addDays(s.joiner.joining_date, HEALTH.MANAGER_FEEDBACK_DUE_DAY)) : "";
  const feedbackLate = !note && s.day >= HEALTH.MANAGER_FEEDBACK_DUE_DAY;

  return (
    <div className="card">
      <div className="mb-3 flex items-center gap-2">
        <Avatar person={s.joiner} size={24} />
        <span className="text-sm font-semibold">{s.joiner.name}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map(({ label, task }) => (
          <li key={label} className="flex items-center gap-2 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{label}</div>
              <div className="text-xs text-fg-3">{task ? dueText(task, snap.today) : "Not in this plan"}</div>
            </div>
            {task && (
              <>
                <StatusChip task={task} today={snap.today} />
                <button type="button" className="w-20 shrink-0 rounded-lg bg-surface-2 px-2 py-1 text-xs font-medium text-fg-2 hover:text-fg" onClick={() => post("/api/tasks", { actorId: me.id, taskId: task.id, status: NEXT[task.status].to })}>
                  {NEXT[task.status].label}
                </button>
              </>
            )}
          </li>
        ))}
        <li className="flex items-center gap-2 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Feedback</div>
            <div className={`text-xs ${feedbackLate ? "text-bad" : "text-fg-3"}`}>{note ? `Last note ${formatDate(note.created_at.slice(0, 10))}` : `Manager note due ${feedbackDue} (Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY})`}</div>
          </div>
          <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${note ? "bg-ok-soft text-ok" : feedbackLate ? "bg-bad-soft text-bad" : "bg-surface-2 text-fg-3"}`}>
            {note ? "Given" : feedbackLate ? "Overdue" : "Not yet"}
          </span>
          <button type="button" className="w-20 shrink-0 rounded-lg bg-surface-2 px-2 py-1 text-xs font-medium text-fg-2 hover:text-fg" onClick={onFeedback}>
            Add
          </button>
        </li>
      </ul>
    </div>
  );
}
