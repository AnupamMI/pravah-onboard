"use client";
// Pieces that appear on more than one dashboard: activity log, feedback form, task row, document viewer.
import { BookOpen, History, X } from "lucide-react";
import { useState } from "react";
import { describeEvent, useData } from "@/lib/client/data";
import { canUpdateTask } from "@/lib/permissions";
import type { DocumentRow, Employee, FeedbackKind, Snapshot, Task } from "@/lib/types";
import { OWNER_LABEL, ownerName } from "@/lib/views";
import { DueLabel, Empty, Section, StatusControl, Tag } from "./ui";

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Recent `events` rows — every write in the app lands here. Optionally filtered to some joiners. */
export function ActivityPanel({ snap, joinerIds, limit = 12 }: { snap: Snapshot; joinerIds?: string[]; limit?: number }) {
  const events = snap.events
    .filter((e) => {
      if (!joinerIds) return true;
      const after = (e.after ?? {}) as { employee_id?: string };
      return !after.employee_id || joinerIds.includes(after.employee_id);
    })
    .slice(0, limit);
  return (
    <Section title="Activity" hint="Every change is an append-only event" action={<History className="h-4 w-4 text-fg-3" aria-hidden />}>
      {events.length === 0 ? (
        <Empty>No activity yet</Empty>
      ) : (
        <ol className="space-y-2.5">
          {events.map((e) => (
            <li key={e.id} className="flex gap-2 text-sm">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <div className="min-w-0">
                <p className="text-fg-2">{describeEvent(e, snap)}</p>
                <p className="text-[11px] text-fg-3">{timeAgo(e.at)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

export function TaskRow({ task, snap, me, showJoiner = false, onOpenDoc }: { task: Task; snap: Snapshot; me: Employee; showJoiner?: boolean; onOpenDoc?: (id: string) => void }) {
  const { post } = useData();
  const joiner = snap.employees.find((e) => e.id === task.employee_id)!;
  const activity = snap.activities.find((a) => a.id === task.activity_id);
  const editable = canUpdateTask(me, task, joiner);
  const ownerIsMe = task.owner_id === me.id;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-line p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {showJoiner && <span className="text-xs font-medium text-accent-text">{joiner.name} ·</span>}
          <span className="text-sm font-medium">{task.title}</span>
          {task.mandatory && <Tag tone="bad">Mandatory</Tag>}
          {task.tags.includes("compliance") && <Tag>Compliance</Tag>}
          {task.origin === "agent_plan_change" && <Tag tone="accent">Plan change</Tag>}
        </div>
        {activity?.what_to_expect && <p className="mt-0.5 text-xs text-fg-3">{activity.what_to_expect}</p>}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <DueLabel task={task} today={snap.today} />
          <span className="text-xs text-fg-3">Owner: {ownerIsMe ? "You" : `${ownerName(snap, task)}${task.owner_role !== "it" ? ` (${OWNER_LABEL[task.owner_role] === "You" ? "Joiner" : OWNER_LABEL[task.owner_role]})` : ""}`}</span>
          {activity?.resources.map((r) =>
            r.doc_id && onOpenDoc ? (
              <button key={r.title} type="button" onClick={() => onOpenDoc(r.doc_id!)} className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
                <BookOpen className="h-3 w-3" aria-hidden /> {r.title}
              </button>
            ) : null,
          )}
        </div>
      </div>
      <StatusControl task={task} canEdit={editable} onChange={(status) => post("/api/tasks", { actorId: me.id, taskId: task.id, status })} />
    </li>
  );
}

export function DocViewer({ doc, onClose }: { doc: DocumentRow | null; onClose: () => void }) {
  if (!doc) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={doc.title}>
      <div className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="label">{doc.kind.replace("_", " ")}</div>
            <h3 className="text-base font-semibold">{doc.title}</h3>
          </div>
          <button type="button" className="btn px-2" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <Markdown text={doc.body} />
        <p className="mt-4 text-xs text-fg-3">Questions: {doc.owner}</p>
      </div>
    </div>
  );
}

/** Minimal markdown: headings, bullets, numbered items, tables, **bold**. Enough for the seeded docs. */
export function Markdown({ text }: { text: string }) {
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") ? <b key={i} className="font-semibold text-fg">{p.slice(2, -2)}</b> : p));
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("# ")) continue; // title shown separately
    if (l.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      i--;
      const cells = rows.filter((r) => !/^\|[-| ]+\|$/.test(r)).map((r) => r.split("|").slice(1, -1).map((c) => c.trim()));
      out.push(
        <table key={i} className="my-2 w-full text-left text-xs">
          <tbody>
            {cells.map((r, ri) => (
              <tr key={ri} className="border-b border-line">
                {r.map((c, ci) => (ri === 0 ? <th key={ci} className="py-1.5 pr-2 font-semibold">{c}</th> : <td key={ci} className="py-1.5 pr-2 text-fg-2">{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
    } else if (/^(- |\d+\. )/.test(l)) {
      out.push(<p key={i} className="my-1 pl-3 text-sm text-fg-2">• {bold(l.replace(/^(- |\d+\. )/, ""))}</p>);
    } else if (l.trim()) {
      out.push(<p key={i} className="my-1.5 text-sm text-fg-2">{bold(l)}</p>);
    }
  }
  return <div>{out}</div>;
}

export function FeedbackForm({ me, joiner, kind, title, hint, onDone }: { me: Employee; joiner: Employee; kind: FeedbackKind; title: string; hint?: string; onDone?: () => void }) {
  const { post } = useData();
  const [rating, setRating] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isSurvey = kind.endsWith("_survey");
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          await post("/api/feedback", { actorId: me.id, employeeId: joiner.id, kind, rating, text });
          setMsg({ ok: true, text: "Saved — visible on every dashboard." });
          setRating(null);
          setText("");
          onDone?.();
        } catch (err) {
          setMsg({ ok: false, text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <div className="text-sm font-medium">{title}</div>
        {hint && <p className="text-xs text-fg-3">{hint}</p>}
      </div>
      <fieldset>
        <legend className="label mb-1.5">{isSurvey ? "How was it? (1 = poor, 5 = great)" : "Rating (optional)"}</legend>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={rating === n}
              onClick={() => setRating(rating === n ? null : n)}
              className={`h-9 w-9 rounded-lg border text-sm font-medium ${rating === n ? "border-accent bg-accent-soft text-accent-text" : "border-line text-fg-2 hover:bg-surface-2"}`}
            >
              {n}
            </button>
          ))}
        </div>
      </fieldset>
      <textarea className="input min-h-20" placeholder={isSurvey ? "What went well? What was confusing?" : `Note about ${joiner.name.split(" ")[0]}…`} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={busy || (isSurvey ? rating === null : rating === null && !text.trim())}>
          {busy ? "Saving…" : isSurvey ? "Submit survey" : "Add feedback"}
        </button>
        {msg && <span className={`text-xs ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
