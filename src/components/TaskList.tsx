"use client";
// Compact, click-to-expand task rows and per-joiner grouped lists.
// Collapsed row: status chip · title · due/overdue · owner. Expanded: description, tags, resources, status control.
import { BookOpen, ChevronDown } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { diffDays, formatDate } from "@/lib/dates";
import type { Health } from "@/lib/health";
import { canUpdateTask } from "@/lib/permissions";
import { byUrgency, daysOverdue, isOverdue } from "@/lib/rules";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { ownerName } from "@/lib/views";
import { Avatar, Empty, HealthBadge, StatusChip, StatusControl, Tag } from "./ui";

export function dueText(t: Task, today: string): string {
  if (t.status === "completed") return t.completed_at ? `Done ${formatDate(t.completed_at.slice(0, 10))}` : "Done";
  if (isOverdue(t, today)) return `Was due ${formatDate(t.due_date)}`;
  const d = diffDays(today, t.due_date);
  return d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due ${formatDate(t.due_date)}`;
}

export function TaskTags({ task }: { task: Task }) {
  return (
    <>
      {task.mandatory && <Tag tone="bad">Mandatory</Tag>}
      {task.tags.includes("compliance") && <Tag>Compliance</Tag>}
      {task.tags.includes("milestone") && <Tag tone="accent">Milestone</Tag>}
      {task.origin === "agent_plan_change" && <Tag tone="accent">Plan change</Tag>}
    </>
  );
}

export function TaskRow({ task, snap, me, showJoiner = false, onOpenDoc }: { task: Task; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void }) {
  const { post } = useData();
  const [open, setOpen] = useState(false);
  const joiner = snap.employees.find((e) => e.id === task.employee_id)!;
  const activity = snap.activities.find((a) => a.id === task.activity_id);
  const editable = canUpdateTask(me, task, joiner);
  const owner = task.owner_id === me.id ? "You" : ownerName(snap, task);
  const late = isOverdue(task, snap.today);

  return (
    <li className={`rounded-xl transition-colors ${open ? "bg-surface-2/70" : "hover:bg-surface-2/50"}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left">
        <StatusChip task={task} today={snap.today} />
        <span className="min-w-0 flex-1 truncate text-sm">
          {showJoiner && <span className="text-fg-3">{joiner.name.split(" ")[0]} · </span>}
          <span className="font-medium">{task.title}</span>
        </span>
        <span className={`hidden shrink-0 text-xs sm:inline ${late ? "text-bad" : "text-fg-3"}`}>{dueText(task, snap.today)}</span>
        <span className="hidden w-24 shrink-0 truncate text-right text-xs text-fg-3 md:inline">{owner}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-fg-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3 px-2.5 pb-3 pt-1">
          {activity?.what_to_expect && <p className="text-sm text-fg-2">{activity.what_to_expect}</p>}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-fg-3">
            <TaskTags task={task} />
            <span>
              {dueText(task, snap.today)}
              {late && ` · ${daysOverdue(task, snap.today)} days late`} · Owner: {owner}
              {task.owner_role === "it" ? "" : ` (${task.owner_role})`}
            </span>
          </div>
          {activity && activity.resources.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {activity.resources.map((r) =>
                r.doc_id && onOpenDoc ? (
                  <button key={r.title} type="button" onClick={() => onOpenDoc(r.doc_id!)} className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline">
                    <BookOpen className="h-3 w-3" aria-hidden /> {r.title}
                  </button>
                ) : (
                  <span key={r.title} className="text-xs text-fg-3">{r.title}</span>
                ),
              )}
            </div>
          )}
          {editable ? (
            <StatusControl task={task} onChange={(status) => post("/api/tasks", { actorId: me.id, taskId: task.id, status })} />
          ) : (
            <p className="text-xs text-fg-3">Only {owner === "IT Helpdesk" ? "IT, the manager or HR" : `${owner}, the manager or HR`} can update this.</p>
          )}
        </div>
      )}
    </li>
  );
}

export function TaskList({ tasks, snap, me, showJoiner, onOpenDoc, limit, empty = "Nothing here" }: { tasks: Task[]; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void; limit?: number; empty?: string }) {
  const [all, setAll] = useState(false);
  if (tasks.length === 0) return <Empty>{empty}</Empty>;
  const shown = limit && !all ? tasks.slice(0, limit) : tasks;
  return (
    <div>
      <ul className="space-y-0.5">
        {shown.map((t) => (
          <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner={showJoiner} onOpenDoc={onOpenDoc} />
        ))}
      </ul>
      {limit && tasks.length > limit && (
        <button type="button" className="mt-1 px-2.5 text-xs font-medium text-accent-text hover:underline" onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all (${tasks.length})`}
        </button>
      )}
    </div>
  );
}

/** Pending work grouped by joiner, top 3 most urgent each. */
export function GroupedPending({ snap, me, groups }: { snap: Snapshot; me: Employee; groups: { joiner: Employee; tasks: Task[]; health: Health }[] }) {
  const withWork = groups.filter((g) => g.tasks.length > 0);
  if (withWork.length === 0) return <Empty>Nothing pending. Nice.</Empty>;
  return (
    <div className="space-y-5">
      {withWork.map((g) => {
        const sorted = [...g.tasks].sort(byUrgency(snap.today));
        const late = sorted.filter((t) => isOverdue(t, snap.today)).length;
        return (
          <div key={g.joiner.id}>
            <div className="mb-1.5 flex flex-wrap items-center gap-2 px-2.5">
              <Avatar person={g.joiner} size={24} />
              <span className="text-sm font-semibold">{g.joiner.name}</span>
              <span className="text-xs text-fg-3">
                {sorted.length} open{late ? ` · ` : ""}
                {late > 0 && <span className="text-bad">{late} overdue</span>}
              </span>
              <span className="ml-auto">
                <HealthBadge health={g.health} name={g.joiner.name} />
              </span>
            </div>
            <TaskList tasks={sorted} snap={snap} me={me} limit={3} />
          </div>
        );
      })}
    </div>
  );
}
