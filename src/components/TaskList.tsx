"use client";
// Compact, click-to-expand task rows and per-joiner grouped lists.
// Collapsed: status chip · title · due/overdue · owner · chevron. Expanded: description, tags, resources, status control.
import { podOf, podsOf } from "@/lib/pods";
import { BookOpen, Check, Circle, CircleDot, Route, Users } from "lucide-react";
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
import { DraftWithAiButton } from "./PrejoinPack";
import { Tip, TipBody } from "./Tip";
import { Avatar, Chevron, Collapse, Empty, HealthBadge, ShowAll, STATUS_LABEL, StatusChip, Tag } from "./ui";

export function dueText(t: Task, today: string): string {
  if (t.status === "completed") return t.completed_at ? `Done ${formatDate(t.completed_at.slice(0, 10))}` : "Done";
  if (isOverdue(t, today)) return `Was due ${formatDate(t.due_date)}`;
  const d = diffDays(today, t.due_date);
  return d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due ${formatDate(t.due_date)}`;
}

/** Short plain status text for compact rows: "30 days late" / "Done 16 Oct" / "Due 27 Dec". */
export function shortDue(t: Task, today: string): string {
  if (isOverdue(t, today)) {
    const d = daysOverdue(t, today);
    return d === 1 ? "1 day late" : `${d} days late`;
  }
  return dueText(t, today);
}

/** Status as an icon (no all-caps chip): ✓ done · ● late · ◉ in progress · ○ open. The words are for screen readers. */
export function StatusIcon({ task, today }: { task: Task; today: string }) {
  if (task.status === "completed" || task.status === "not_needed")
    return (
      <span className="inline-flex text-ok" title="Done">
        <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
        <span className="sr-only">Done:</span>
      </span>
    );
  if (isOverdue(task, today))
    return (
      <span className="inline-flex text-bad" title="Late">
        <span className="m-[3px] h-2.5 w-2.5 rounded-full bg-current" aria-hidden />
        <span className="sr-only">Late:</span>
      </span>
    );
  const busy = task.status === "in_progress" || task.status === "awaiting_verification";
  const Icon = busy ? CircleDot : Circle;
  return (
    <span className="inline-flex text-fg-2" title={busy ? "In progress" : "Not started"}>
      <Icon className="h-4 w-4" strokeWidth={2.2} aria-hidden />
      <span className="sr-only">{busy ? "In progress:" : "Not started:"}</span>
    </span>
  );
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

export function TaskRow({ task, snap, me, showJoiner = false, onOpenDoc, compact = false, defaultOpen = false, readOnly = false }: { task: Task; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void; compact?: boolean; defaultOpen?: boolean; /** Details only, no controls (a manager or HR looking at a joiner's map). */ readOnly?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const joiner = snap.employees.find((e) => e.id === task.employee_id)!;
  const activity = snap.activities.find((a) => a.id === task.activity_id);
  const editable = canUpdateTask(me, task, joiner);
  const owner = task.owner_id === me.id ? "You" : ownerName(snap, task);
  const late = isOverdue(task, snap.today);

  const ownerShort = owner === "You" || owner === "IT Helpdesk" ? owner : owner.split(" ")[0];

  return (
    <li className={`border-t-[1.5px] border-line first:border-t-0 ${open ? "bg-raised" : ""}`}>
      {compact ? (
        // Compact row (Pending & overdue): icon · title (up to 2 lines) · "30 days late" · owner's first name · arrow.
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-raised">
          <span className="mt-[3px] shrink-0">
            <StatusIcon task={task} today={snap.today} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 font-medium break-words">
              {showJoiner && <span className="text-fg-2">{joiner.name.split(" ")[0]} · </span>}
              {task.title}
            </span>
            <span className="block text-[13px] sm:hidden">
              <span className={late ? "font-semibold text-bad" : "text-fg-2"}>{shortDue(task, snap.today)}</span>
              <span className="text-fg-2"> · {ownerShort}</span>
            </span>
          </span>
          <span className={`mt-px hidden shrink-0 text-[14px] sm:inline ${late ? "font-semibold text-bad" : "text-fg-2"}`}>{shortDue(task, snap.today)}</span>
          <span className="mt-px hidden w-20 shrink-0 truncate text-right text-[14px] text-fg-2 sm:inline">{ownerShort}</span>
          <span className="mt-[2px] shrink-0">
            <Chevron open={open} />
          </span>
        </button>
      ) : (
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
      )}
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
          {readOnly ? (
            <p className="meta" data-read-only>
              View only here. To update it, use {joiner.name.split(" ")[0]}&apos;s tasks on your dashboard.
            </p>
          ) : ackOf(task) ? (
            <AckControl task={task} snap={snap} me={me} onOpenDoc={onOpenDoc} />
          ) : editable || task.verify !== "none" ? (
            <TaskEvidence task={task} snap={snap} me={me} onOpenDoc={onOpenDoc} />
          ) : (
            <p className="meta">Only {owner === "IT Helpdesk" ? "IT" : owner}, the manager or HR can update this.</p>
          )}
          {!readOnly && (task.phase === "pre" || task.id.endsWith("__kra")) ? <DraftWithAiButton snap={snap} viewer={me} task={task} /> : null}
        </div>
      </Collapse>
    </li>
  );
}

export function TaskList({ tasks, snap, me, showJoiner, onOpenDoc, limit, emptyTitle = "Nothing here", emptyText, compact }: { tasks: Task[]; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void; limit?: number; emptyTitle?: string; emptyText?: string; compact?: boolean }) {
  const [all, setAll] = useState(false);
  if (tasks.length === 0) return <Empty title={emptyTitle}>{emptyText}</Empty>;
  const shown = limit && !all ? tasks.slice(0, limit) : tasks;
  return (
    <div>
      <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
        {shown.map((t) => (
          <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner={showJoiner} onOpenDoc={onOpenDoc} compact={compact} />
        ))}
      </ul>
      {limit && <ShowAll total={tasks.length} shown={limit} open={all} onToggle={() => setAll((a) => !a)} />}
    </div>
  );
}

/** Pending work grouped by joiner, top 3 most urgent each, as compact rows (manager and HR). */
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
                {sorted.length} open{late > 0 && <>, <b className="font-semibold text-bad">{late} late</b></>}
              </span>
              <span className="ml-auto">
                <HealthBadge health={g.health} name={g.joiner.name} />
              </span>
            </div>
            <TaskList tasks={sorted} snap={snap} me={me} limit={3} compact />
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
