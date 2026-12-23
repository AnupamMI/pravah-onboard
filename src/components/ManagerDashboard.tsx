"use client";
import { Flag } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { RULES } from "@/lib/rules";
import type { Snapshot } from "@/lib/types";
import { joinersOf, type JoinerSummary } from "@/lib/views";
import { AppShell } from "./AppShell";
import { ActivityPanel, FeedbackForm, TaskRow, timeAgo } from "./shared";
import { Avatar, Bar, Empty, Section, Tag } from "./ui";

export function ManagerDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "manager");
  return <AppShell me={me}>{snap && me && <ManagerView snap={snap} meId={me.id} />}</AppShell>;
}

/** My responsibilities: manager-owned work, grouped the way the brief asks. */
const RESPONSIBILITY_GROUPS = [
  { label: "KRA & goal setting", keys: ["success_measures", "kra", "manager_brief"] },
  { label: "Buddy coordination", keys: ["mgr_buddy_calls"] },
  { label: "Role shadowing & business context", keys: ["functional_overview", "skip_level"] },
  { label: "Go-live & certification", keys: ["go_live"] },
];

function ManagerView({ snap, meId }: { snap: Snapshot; meId: string }) {
  const me = snap.employees.find((e) => e.id === meId)!;
  const mine = joinersOf(snap, (j) => j.manager_id === me.id);
  const [feedbackFor, setFeedbackFor] = useState<string>(mine[0]?.joiner.id ?? "");
  const ids = mine.map((m) => m.joiner.id);
  const open = snap.tasks
    .filter((t) => ids.includes(t.employee_id) && t.status !== "completed" && t.due_date <= addDays(snap.today, 7))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const myTasks = snap.tasks.filter((t) => ids.includes(t.employee_id) && t.owner_id === me.id && t.status !== "completed");
  const feedbackJoiner = mine.find((m) => m.joiner.id === feedbackFor)?.joiner;

  return (
    <div className="space-y-4">
      <div>
        <p className="label">Hiring manager · {me.department}</p>
        <h1 className="text-2xl font-semibold">{me.name.split(" ")[0]}&apos;s joiners</h1>
        <p className="text-sm text-fg-2">{mine.length} people onboarding · {open.filter((t) => t.due_date < snap.today).length} overdue items across the team</p>
      </div>

      {mine.length === 0 ? (
        <Empty>No joiners report to you right now.</Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {mine.map((s) => (
            <JoinerCard key={s.joiner.id} s={s} today={snap.today} />
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Section title="Pending & overdue" hint="Open items due within 7 days or already late, for all your joiners. You can update any of them.">
            {open.length === 0 ? (
              <Empty>Nothing pending this week.</Empty>
            ) : (
              <ul className="space-y-2">
                {open.map((t) => (
                  <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner />
                ))}
              </ul>
            )}
          </Section>

          <Section title="My responsibilities" hint="Things only you can do for your joiners">
            <div className="space-y-3">
              {RESPONSIBILITY_GROUPS.map((g) => {
                const list = myTasks.filter((t) => g.keys.some((k) => t.id.endsWith(`__${k}`)));
                return (
                  <div key={g.label}>
                    <div className="label mb-1.5">{g.label}</div>
                    {list.length === 0 ? (
                      <p className="text-xs text-fg-3">All done ✓</p>
                    ) : (
                      <ul className="space-y-2">
                        {list.map((t) => (
                          <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner />
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              <FeedbackDue mine={mine} />
            </div>
          </Section>
        </div>

        <div className="space-y-4">
          <Section title="Add feedback" hint="Manager notes feed the health score and HR insights">
            {feedbackJoiner ? (
              <div className="space-y-3">
                <select className="input" value={feedbackFor} onChange={(e) => setFeedbackFor(e.target.value)} aria-label="Joiner">
                  {mine.map((m) => (
                    <option key={m.joiner.id} value={m.joiner.id}>
                      {m.joiner.name}
                    </option>
                  ))}
                </select>
                <FeedbackForm key={feedbackFor} me={me} joiner={feedbackJoiner} kind="manager_note" title={`Note on ${feedbackJoiner.name}`} />
              </div>
            ) : (
              <Empty>No joiners</Empty>
            )}
          </Section>
          <Section title="Recent feedback">
            <FeedbackList snap={snap} ids={ids} />
          </Section>
          <ActivityPanel snap={snap} joinerIds={ids} limit={8} />
        </div>
      </div>
    </div>
  );
}

function JoinerCard({ s, today }: { s: JoinerSummary; today: string }) {
  const behind = s.progress < s.expected - 15;
  return (
    <div className="card space-y-3">
      <div className="flex items-center gap-3">
        <Avatar person={s.joiner} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{s.joiner.name}</div>
          <div className="truncate text-xs text-fg-3">{s.joiner.designation} · Day {s.day}</div>
        </div>
        <span className="text-lg font-semibold">{s.progress}%</span>
      </div>
      <Bar pct={s.progress} tone={behind ? "bad" : "accent"} />
      <div className="flex flex-wrap gap-1.5">
        {s.overdue.length > 0 ? <Tag tone="bad">{s.overdue.length} overdue</Tag> : <Tag tone="ok">Nothing overdue</Tag>}
        {s.overdueMandatory.length > 0 && <Tag tone="bad">{s.overdueMandatory.length} mandatory late</Tag>}
        <Tag>Expected {s.expected}%</Tag>
      </div>
      {s.nextMilestone && (
        <p className="flex items-center gap-1.5 text-xs text-fg-2">
          <Flag className="h-3 w-3 text-accent-text" aria-hidden />
          Next milestone: {s.nextMilestone.title.split(",")[0]} · {formatDate(s.nextMilestone.due_date)} ({diffDays(today, s.nextMilestone.due_date) >= 0 ? `in ${diffDays(today, s.nextMilestone.due_date)}d` : `${-diffDays(today, s.nextMilestone.due_date)}d late`})
        </p>
      )}
    </div>
  );
}

function FeedbackDue({ mine }: { mine: JoinerSummary[] }) {
  const due = RULES.MANAGER_FEEDBACK_DUE_DAY;
  const missing = mine.filter((s) => s.day >= due && !s.feedback.some((f) => f.kind === "manager_note"));
  return (
    <div>
      <div className="label mb-1.5">Feedback</div>
      {missing.length === 0 ? (
        <p className="text-xs text-fg-3">All manager notes up to date ✓</p>
      ) : (
        <ul className="space-y-1">
          {missing.map((s) => (
            <li key={s.joiner.id} className="flex items-center gap-2 text-sm">
              <Tag tone="bad">Due</Tag> Manager note for {s.joiner.name} (expected by Day {due}, now Day {s.day})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FeedbackList({ snap, ids, limit = 6 }: { snap: Snapshot; ids: string[]; limit?: number }) {
  const list = snap.feedback.filter((f) => ids.includes(f.employee_id)).slice(0, limit);
  if (list.length === 0) return <Empty>No feedback yet</Empty>;
  return (
    <ul className="space-y-3">
      {list.map((f) => {
        const author = snap.employees.find((e) => e.id === f.author_id);
        const about = snap.employees.find((e) => e.id === f.employee_id);
        return (
          <li key={f.id} className="text-sm">
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag tone={f.rating !== null && f.rating <= 2 ? "bad" : "default"}>{f.kind.replace("_", " ")}</Tag>
              {f.rating !== null && <span className="text-xs text-fg-2">{f.rating}/5</span>}
              <span className="text-xs text-fg-3">{about?.name} · by {author?.name} · {timeAgo(f.created_at)}</span>
            </div>
            {f.text && <p className="mt-1 text-fg-2">“{f.text}”</p>}
          </li>
        );
      })}
    </ul>
  );
}
