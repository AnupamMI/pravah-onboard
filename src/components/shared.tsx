"use client";
// Pieces that appear on more than one dashboard: activity log, feedback form, task row, document viewer.
import { History } from "lucide-react";
import { useState } from "react";
import { describeEvent, useData } from "@/lib/client/data";
import { diffDays } from "@/lib/dates";
import type { DocumentRow, Employee, FeedbackKind, Snapshot } from "@/lib/types";
import { Empty, Modal, Section, ShowAll, Tag } from "./ui";

/** Feedback is stamped with the simulated day: say how long ago that was in simulated time. */
export function simAgo(iso: string, today: string): string {
  const d = diffDays(iso.slice(0, 10), today);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Recent `events` rows — every write in the app lands here. Optionally filtered to some joiners. */
export function ActivityPanel({ snap, joinerIds, limit = 3 }: { snap: Snapshot; joinerIds?: string[]; limit?: number }) {
  const [all, setAll] = useState(false);
  const events = snap.events.filter((e) => {
    if (!joinerIds) return true;
    const after = (e.after ?? {}) as { employee_id?: string };
    return !after.employee_id || joinerIds.includes(after.employee_id);
  });
  const shown = events.slice(0, all ? 30 : limit);
  return (
    <Section title="Activity" subtitle="Every change anyone makes, newest first — it's an append-only log" icon={History} info="activity">
      {shown.length === 0 ? (
        <Empty title="No activity yet">Changes to tasks, feedback and the clock will appear here.</Empty>
      ) : (
        <ol className="space-y-3">
          {shown.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span className="mt-2 h-2 w-2 shrink-0 rounded-full border border-edge bg-accent" aria-hidden />
              <div className="min-w-0">
                <p>{describeEvent(e, snap)}</p>
                <p className="meta">{timeAgo(e.at)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      <ShowAll total={Math.min(events.length, 30)} shown={limit} open={all} onToggle={() => setAll((a) => !a)} />
    </Section>
  );
}

export function DocViewer({ doc, onClose }: { doc: DocumentRow | null; onClose: () => void }) {
  if (!doc) return null;
  return (
    <Modal title={doc.title} onClose={onClose}>
      <div className="mb-3"><Tag tone="accent">{doc.kind.replace("_", " ")}{doc.department ? ` · ${doc.department}` : ""}</Tag></div>
      <Markdown text={doc.body} />
      <p className="meta mt-4">Questions: {doc.owner}</p>
    </Modal>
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
        <table key={i} className="my-2 w-full text-left text-[13px]">
          <tbody>
            {cells.map((r, ri) => (
              <tr key={ri} className="border-b border-line">
                {r.map((c, ci) => (ri === 0 ? <th key={ci} className="py-2 pr-2 font-semibold">{c}</th> : <td key={ci} className="py-1.5 pr-2 text-fg-2">{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
    } else if (/^(- |\d+\. )/.test(l)) {
      out.push(<p key={i} className="my-1 pl-3 text-fg-2">• {bold(l.replace(/^(- |\d+\. )/, ""))}</p>);
    } else if (l.trim()) {
      out.push(<p key={i} className="my-1.5 text-fg-2">{bold(l)}</p>);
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
        <div className="text-lg leading-6 font-semibold">{title}</div>
        {hint && <p className="meta mt-0.5">{hint}</p>}
      </div>
      <fieldset>
        <legend className="label mb-2">{isSurvey ? "How was it? (1 = poor, 5 = great)" : "Rating (optional)"}</legend>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={rating === n}
              onClick={() => setRating(rating === n ? null : n)}
              aria-label={`Rating ${n}`}
              className={`num h-11 w-11 rounded-[10px] border-2 border-edge text-base transition-colors ${rating === n ? "bg-accent text-accent-fg" : "bg-raised text-fg hover:bg-surface-2"}`}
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
        {msg && <span role="status" className={`text-[13px] font-semibold ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

export function FeedbackList({ snap, ids, limit = 3, kinds }: { snap: Snapshot; ids: string[]; limit?: number; kinds?: FeedbackKind[] }) {
  const [all, setAll] = useState(false);
  const list = snap.feedback.filter((f) => ids.includes(f.employee_id) && (!kinds || kinds.includes(f.kind)));
  if (list.length === 0) return <Empty title="No feedback yet">Notes and survey answers will appear here as soon as they&apos;re written.</Empty>;
  return (
    <div>
      <ul className="space-y-4">
        {list.slice(0, all ? list.length : limit).map((f) => {
          const author = snap.employees.find((e) => e.id === f.author_id);
          const about = snap.employees.find((e) => e.id === f.employee_id);
          return (
            <li key={f.id} className="border-l-[3px] border-line pl-3">
              <div className="flex flex-wrap items-center gap-2">
                <Tag tone={f.rating !== null && f.rating <= 2 ? "bad" : "default"}>{FEEDBACK_LABEL[f.kind]}</Tag>
                {f.rating !== null && <span className="num text-[13px]">{f.rating}/5</span>}
                <span className="meta">
                  {about && about.id !== f.author_id ? `${about.name} · ` : ""}by {author?.name} · {simAgo(f.created_at, snap.today)}
                </span>
              </div>
              {f.text && <p className="mt-1.5 text-fg-2">“{f.text}”</p>}
            </li>
          );
        })}
      </ul>
      <ShowAll total={list.length} shown={limit} open={all} onToggle={() => setAll((a) => !a)} />
    </div>
  );
}

export const FEEDBACK_LABEL: Record<FeedbackKind, string> = { manager_note: "Manager note", buddy_note: "Buddy note", day30_survey: "Day-30 survey", day90_survey: "Day-90 survey" };
