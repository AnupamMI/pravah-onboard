"use client";
// Compact, click-to-expand task rows and per-joiner grouped lists.
// Collapsed: status chip · title · due/overdue · owner · chevron. Expanded: description, tags, resources, status control.
import { podOf, podsOf } from "@/lib/pods";
import { BookOpen, Route, Users } from "lucide-react";
import { useState } from "react";
import { diffDays, formatDate } from "@/lib/dates";
import type { Health } from "@/lib/health";
import { canUpdateTask } from "@/lib/permissions";
import { byUrgency, daysOverdue, isOverdue } from "@/lib/rules";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { isQuiz } from "@/lib/verification";
import { ackOf } from "@/lib/policyAcks";
import { AckControl } from "./Policies";
import { ownerName } from "@/lib/views";
import { TaskEvidence, TrustChip } from "./Verification";
import { Tip, TipBody } from "./Tip";
import { Avatar, Chevron, Collapse, Empty, HealthBadge, ShowAll, STATUS_LABEL, StatusChip, Tag } from "./ui";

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
      {task.tags.includes("compliance") && <Tag tone="warn">Compliance</Tag>}
      {task.tags.includes("milestone") && <Tag tone="accent">Milestone</Tag>}
      {task.origin === "agent_plan_change" && <AdaptedTag task={task} />}
    </>
  );
}

/** "Adapted by Journey agent" — the tooltip says why (written when a person approved the plan change). */
export function AdaptedTag({ task, compact = false }: { task: Task; compact?: boolean }) {
  return (
    <Tip content={<TipBody title="Adapted by the Journey agent" lines={[task.adapted_note ?? "Changed by an approved plan change.", "A person approved this change — agents never change plans on their own."]} />}>
      <span tabIndex={0} className="chip cursor-help" style={{ background: "var(--agent-journey-soft)" }}>
        <Route className="h-3 w-3" style={{ color: "var(--agent-journey)" }} strokeWidth={2.5} aria-hidden />
        {compact ? "Adapted" : "Adapted by Journey agent"}
      </span>
    </Tip>
  );
}

export function TaskRow({ task, snap, me, showJoiner = false, onOpenDoc }: { task: Task; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const joiner = snap.employees.find((e) => e.id === task.employee_id)!;
  const activity = snap.activities.find((a) => a.id === task.activity_id);
  const editable = canUpdateTask(me, task, joiner);
  const owner = task.owner_id === me.id ? "You" : ownerName(snap, task);
  const late = isOverdue(task, snap.today);

  return (
    <li className={`border-t-[1.5px] border-line first:border-t-0 ${open ? "bg-raised" : ""}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-raised">
        <StatusChip task={task} today={snap.today} />
        <span className="min-w-0 flex-1 truncate">
          {showJoiner && <span className="text-fg-2">{joiner.name.split(" ")[0]} · </span>}
          <span className="font-medium">{task.title}</span>
          {task.origin === "agent_plan_change" && (
            <span className="chip ml-2 align-[1px]" style={{ background: "var(--agent-journey-soft)" }}>
              <Route className="h-3 w-3" style={{ color: "var(--agent-journey)" }} strokeWidth={2.5} aria-hidden />
              Adapted
            </span>
          )}
          {task.status === "completed" && <span className="ml-2 align-[1px]"><TrustChip task={task} snap={snap} /></span>}
        </span>
        <span className={`hidden shrink-0 text-[14px] sm:inline ${late ? "font-semibold text-bad" : "text-fg-2"}`}>{dueText(task, snap.today)}</span>
        <span className="hidden w-28 shrink-0 truncate text-right text-[14px] text-fg-2 md:inline">{owner}</span>
        <Chevron open={open} />
      </button>
      <Collapse open={open}>
        <div className="space-y-3 px-3 pt-1 pb-4">
          {activity?.what_to_expect && <p className="text-fg-2">{activity.what_to_expect}</p>}
          {task.id.endsWith("__cohort_ceo") && <PodLine snap={snap} employeeId={task.employee_id} />}
          <div className="flex flex-wrap items-center gap-2">
            <TaskTags task={task} />
            <span className="meta">
              {STATUS_LABEL[task.status]} · {dueText(task, snap.today)}
              {late && ` · ${daysOverdue(task, snap.today)} days late`} · Owner: {owner}
              {task.owner_role === "it" ? "" : ` (${task.owner_role})`}
            </span>
          </div>
          {activity && activity.resources.length > 0 && !isQuiz(task.verify) && (
            <div className="flex flex-wrap gap-3">
              {activity.resources.map((r) =>
                r.doc_id && onOpenDoc ? (
                  <button key={r.title} type="button" onClick={() => onOpenDoc(r.doc_id!)} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline">
                    <BookOpen className="h-4 w-4" aria-hidden /> {r.title}
                  </button>
                ) : (
                  <span key={r.title} className="meta">{r.title}</span>
                ),
              )}
            </div>
          )}
          {ackOf(task) ? (
            <AckControl task={task} snap={snap} me={me} onOpenDoc={onOpenDoc} />
          ) : editable || task.verify !== "none" ? (
            <TaskEvidence task={task} snap={snap} me={me} onOpenDoc={onOpenDoc} />
          ) : (
            <p className="meta">Only {owner === "IT Helpdesk" ? "IT" : owner}, the manager or HR can update this.</p>
          )}
        </div>
      </Collapse>
    </li>
  );
}

export function TaskList({ tasks, snap, me, showJoiner, onOpenDoc, limit, emptyTitle = "Nothing here", emptyText }: { tasks: Task[]; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void; limit?: number; emptyTitle?: string; emptyText?: string }) {
  const [all, setAll] = useState(false);
  if (tasks.length === 0) return <Empty title={emptyTitle}>{emptyText}</Empty>;
  const shown = limit && !all ? tasks.slice(0, limit) : tasks;
  return (
    <div>
      <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
        {shown.map((t) => (
          <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner={showJoiner} onOpenDoc={onOpenDoc} />
        ))}
      </ul>
      {limit && <ShowAll total={tasks.length} shown={limit} open={all} onToggle={() => setAll((a) => !a)} />}
    </div>
  );
}

/** Pending work grouped by joiner, top 3 most urgent each. */
export function GroupedPending({ snap, me, groups }: { snap: Snapshot; me: Employee; groups: { joiner: Employee; tasks: Task[]; health: Health }[] }) {
  const withWork = groups.filter((g) => g.tasks.length > 0);
  if (withWork.length === 0) return <Empty title="Nothing pending">No open tasks are due in the next 7 days, and nothing is late.</Empty>;
  return (
    <div className="space-y-6">
      {withWork.map((g) => {
        const sorted = [...g.tasks].sort(byUrgency(snap.today));
        const late = sorted.filter((t) => isOverdue(t, snap.today)).length;
        return (
          <div key={g.joiner.id}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Avatar person={g.joiner} size={28} />
              <span className="font-semibold">{g.joiner.name}</span>
              <span className="meta">
                {sorted.length} open{late > 0 && <> · <b className="font-semibold text-bad">{late} overdue</b></>}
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

/** Week-4 Cohort: the pod attends together. */
function PodLine({ snap, employeeId }: { snap: Snapshot; employeeId: string }) {
  const pod = podOf(podsOf(snap.pods ?? [], snap.employees), employeeId);
  const others = pod?.members.filter((m) => m.id !== employeeId) ?? [];
  if (!pod || !others.length) return null;
  return (
    <p className="meta flex items-center gap-1.5">
      <Users className="h-4 w-4 text-accent-text" aria-hidden /> Attending together with {pod.name}: {others.map((m) => m.name).join(", ")}
    </p>
  );
}
