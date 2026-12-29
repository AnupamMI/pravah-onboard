"use client";
// Policy acknowledgements: the joiner's "I acknowledge vN" on their task, and HR's "Missing acknowledgements" panel
// (per policy version, who hasn't acknowledged) with "Publish a new version". Reminders for missing ones are drafted
// by the Follow-up agent and wait in the approval queue — nothing is sent from here.
import { BadgeCheck, BookOpen, FileCheck2, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { ackOf, missingAcknowledgements } from "@/lib/policyAcks";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { Section } from "./ui";

export function AckControl({ task, snap, me, onOpenDoc }: { task: Task; snap: Snapshot; me: Employee; onOpenDoc?: (id: string) => void }) {
  const { post } = useData();
  const ack = ackOf(task)!;
  const v = snap.policy_versions.find((x) => x.doc_id === ack.doc_id && x.version === ack.version);
  const doc = snap.documents.find((d) => d.id === ack.doc_id);
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mine = me.id === task.employee_id;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/policies", { action: "acknowledge", actorId: me.id, taskId: task.id });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-[10px] border-2 border-edge bg-surface p-3">
      {v && (
        <p className="text-[15px]">
          <b className="font-semibold">What changed in v{ack.version}</b> ({formatDate(v.published_on)}): {v.note}
        </p>
      )}
      {doc && onOpenDoc && (
        <button type="button" onClick={() => onOpenDoc(doc.id)} className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline">
          <BookOpen className="h-4 w-4" aria-hidden /> Read {doc.title}
        </button>
      )}
      {task.status === "completed" ? (
        <p className="inline-flex items-center gap-1.5 font-medium text-ok">
          <BadgeCheck className="h-4 w-4" aria-hidden /> Acknowledged v{ack.version} on {formatDate(String(task.completed_at).slice(0, 10))}
        </p>
      ) : task.status === "not_needed" ? (
        <p className="meta">Replaced by a newer version.</p>
      ) : mine ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-11 items-center gap-2 text-[15px]">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
            I have read {doc?.title ?? "this policy"} v{ack.version} and I acknowledge it
          </label>
          <button type="button" className="btn-primary btn-sm" disabled={!ticked || busy} onClick={submit}>
            <FileCheck2 className="h-4 w-4" aria-hidden /> {busy ? "Saving…" : `I acknowledge v${ack.version}`}
          </button>
        </div>
      ) : (
        <p className="meta">Waiting for {snap.employees.find((e) => e.id === task.employee_id)?.name.split(" ")[0] ?? "the joiner"} to acknowledge — only they can.</p>
      )}
      {err && <p className="font-medium text-bad" role="alert">{err}</p>}
    </div>
  );
}

export function MissingAcks({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const rows = useMemo(() => missingAcknowledgements(snap), [snap]);
  const [doc, setDoc] = useState(rows[0]?.doc_id ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ version: number; ack_tasks: number }>("/api/policies", { action: "publish", actorId: me.id, docId: doc, note });
      setMsg({ ok: true, text: `Published v${r.version}. ${r.ack_tasks} joiner${r.ack_tasks === 1 ? "" : "s"} got an acknowledgement task (due in 7 days).` });
      setNote("");
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const policies = snap.documents.filter((d) => d.kind === "policy");
  return (
    <Section title="Missing acknowledgements" subtitle="Per policy version: who hasn't acknowledged yet. v1 is acknowledged through the knowledge check; a new version asks again" icon={FileCheck2} id="missing-acknowledgements">
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.doc_id} className="panel p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">
                {r.title} <span className="chip bg-neutral-soft align-[1px] normal-case tracking-normal">v{r.version}</span>
              </p>
              <p className="meta num">
                {r.acked} of {r.required} acknowledged
              </p>
            </div>
            {r.note && (
              <p className="meta mt-0.5">
                v{r.version} · {r.published_on ? formatDate(r.published_on) : ""} · {r.note}
              </p>
            )}
            {r.missing.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {r.missing.map((m) => (
                  <li key={m.task.id} className={`chip normal-case tracking-normal ${m.overdue ? "bg-bad-soft" : "bg-warn-soft"}`}>
                    {m.employee.name} · {m.overdue ? `overdue since ${formatDate(m.task.due_date)}` : `open ${m.daysOpen} d`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-medium text-ok">
                <BadgeCheck className="h-4 w-4" aria-hidden /> Everyone who needs to has acknowledged v{r.version}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="meta mt-3">Reminders for missing acknowledgements are drafted by the Follow-up agent after 3 days and wait in the approval queue — nothing is sent without your click.</p>
      <form onSubmit={publish} className="mt-4 grid grid-cols-1 gap-3 border-t-2 border-hairline pt-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="label">Policy</span>
          <select className="select py-2" value={doc} onChange={(e) => setDoc(e.target.value)}>
            {policies.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">What changed (one line)</span>
          <input className="input py-2" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Gifts above ₹2,000 now need a manager's approval" required minLength={3} />
        </label>
        <button type="submit" className="btn-primary" disabled={busy || note.trim().length < 3 || !doc}>
          <Send className="h-4 w-4" aria-hidden /> {busy ? "Publishing…" : "Publish new version"}
        </button>
      </form>
      <div aria-live="polite" className="mt-2 min-h-6 text-[14px]">
        {msg && <p className={msg.ok ? "font-medium text-ok" : "font-medium text-bad"}>{msg.text}</p>}
      </div>
    </Section>
  );
}
