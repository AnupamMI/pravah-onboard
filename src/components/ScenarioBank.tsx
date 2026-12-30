"use client";
// HR › AI Control Room › Scenario bank: the workplace scenarios used in knowledge checks. The AI wrote them once
// (npm run scenario:warm); a joiner only ever sees APPROVED ones. HR approves, rejects or edits them here.
import { Check, ChevronDown, ClipboardCheck, Pencil, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJsonEarly } from "@/lib/client/statePrefetch";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { ModuleCounts, ScenarioRow, ScenarioStatus } from "@/lib/scenarios";
import type { Employee, Snapshot } from "@/lib/types";
import { Empty, Section } from "./ui";

type Row = ScenarioRow & { reviewed_by_name: string | null; edited_by_name: string | null };
type Bank = { modules: { doc_id: string; title: string; counts: ModuleCounts }[]; scenarios: Row[] };
type Filter = "all" | ScenarioStatus;

const STATUS: Record<ScenarioStatus, { label: string; cls: string }> = {
  approved: { label: "Approved", cls: "bg-ok-soft" },
  draft: { label: "Draft · not shown to joiners", cls: "bg-warn-soft" },
  rejected: { label: "Rejected · never shown", cls: "bg-bad-soft" },
};
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["draft", "Draft"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
];
const LOADING_ROWS = 10; // modules with a knowledge check: the loading state keeps their space (no layout shift)

export function ScenarioBank({ snap, me }: { snap: Snapshot; me: Employee }) {
  const [bank, setBank] = useState<Bank | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      // The first load usually comes from the request the HTML already started (statePrefetch.ts).
      const r = await fetchJsonEarly(`/api/scenarios?actorId=${encodeURIComponent(me.id)}`);
      if (!r.ok) throw new Error(String(r.json.error ?? r.status));
      setBank(r.json.result as Bank);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [me.id]);
  const tick = snap.stamp ?? snap.events[0]?.id;
  const first = useRef(true);
  useEffect(() => {
    // First load at once; after a change, a moment later (the write lands just after its response).
    const id = setTimeout(load, first.current ? 0 : 400);
    first.current = false;
    return () => clearTimeout(id);
  }, [load, tick]);

  return <BankView bank={bank} err={err} me={me} open={open} setOpen={setOpen} onChanged={load} />;
}

/** The section before its data arrives: the same boxes with "Loading…", so nothing below it moves. */
export function ScenarioBankSkeleton() {
  return <BankView bank={null} err={null} me={null} open={null} setOpen={() => {}} onChanged={() => {}} />;
}

const blankCounts = (doc_id: string): ModuleCounts => ({ doc_id, approved: 0, draft: 0, rejected: 0, total: 0 });

function Counts({ c, loading = false }: { c: Omit<ModuleCounts, "doc_id" | "total">; loading?: boolean }) {
  const n = (x: number) => (loading ? "–" : x);
  return (
    <>
      <span className="chip bg-ok-soft normal-case tracking-normal">{n(c.approved)} approved</span>
      <span className="chip bg-warn-soft normal-case tracking-normal">{n(c.draft)} draft</span>
      <span className="chip bg-bad-soft normal-case tracking-normal">{n(c.rejected)} rejected</span>
    </>
  );
}

function BankView({ bank, err, me, open, setOpen, onChanged }: { bank: Bank | null; err: string | null; me: Employee | null; open: string | null; setOpen: (k: string | null) => void; onChanged: () => void }) {
  const total = (bank?.modules ?? []).reduce((a, m) => ({ approved: a.approved + m.counts.approved, draft: a.draft + m.counts.draft, rejected: a.rejected + m.counts.rejected }), { approved: 0, draft: 0, rejected: 0 });
  return (
    <Section
      id="scenario-bank"
      title="Scenario bank"
      subtitle="Workplace scenarios for knowledge checks — joiners see them after you approve"
      icon={ClipboardCheck}
      count={bank ? total.draft : undefined}
    >
      <p className="meta mb-3">
        Each attempt is 3 questions on the document + 2 approved scenarios from one set; after a fail the next set is used. A topic with fewer than 2 approved scenarios in a set gets 5 document questions instead. Nothing here is written while a joiner takes a check.
      </p>
      {err && !bank && (
        <p className="mb-3 text-[14px] font-medium text-bad" role="alert">
          {err}
        </p>
      )}
      <p className="mb-3 flex flex-wrap gap-2" aria-label="Whole bank">
        <Counts c={total} loading={!bank} />
      </p>
      {bank && bank.modules.length === 0 ? (
        <Empty title="No knowledge checks yet">Scenarios appear here for every topic that has a knowledge check.</Empty>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
          {bank && me
            ? bank.modules.map((m) => (
                <li key={m.doc_id} className="border-t-[1.5px] border-line first:border-t-0">
                  <ModuleRow m={m} rows={bank.scenarios.filter((s) => s.doc_id === m.doc_id)} open={open === m.doc_id} onToggle={() => setOpen(open === m.doc_id ? null : m.doc_id)} me={me} onChanged={onChanged} />
                </li>
              ))
            : Array.from({ length: LOADING_ROWS }, (_, i) => (
                <li key={i} className="border-t-[1.5px] border-line first:border-t-0">
                  <div className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
                    <span className="meta min-w-[10rem] flex-1">Loading…</span>
                    <span className="flex flex-wrap gap-1.5">
                      <Counts c={blankCounts("")} loading />
                    </span>
                    <span className="h-4 w-4 shrink-0" aria-hidden />
                  </div>
                </li>
              ))}
        </ul>
      )}
    </Section>
  );
}

function ModuleRow({ m, rows, open, onToggle, me, onChanged }: { m: Bank["modules"][number]; rows: Row[]; open: boolean; onToggle: () => void; me: Employee; onChanged: () => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = rows.filter((s) => filter === "all" || s.status === filter);
  const sets = [...new Set(shown.map((s) => s.set_no))].sort((a, b) => a - b);
  const panel = `scenarios-${m.doc_id}`;
  return (
    <>
      <button type="button" className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-left hover:bg-surface-2" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={onToggle}>
        <span className="min-w-[10rem] flex-1 font-semibold">{m.title}</span>
        <span className="flex flex-wrap gap-1.5">
          <Counts c={m.counts} />
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div id={panel} className="border-t-[1.5px] border-line bg-raised px-3 py-3">
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show">
            {FILTERS.map(([f, label]) => (
              <button key={f} type="button" className={`chip normal-case tracking-normal ${filter === f ? "bg-accent-soft" : "bg-raised"}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {label} ({f === "all" ? rows.length : rows.filter((s) => s.status === f).length})
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="meta">Nothing here.</p>
          ) : (
            <div className="space-y-4">
              {sets.map((n) => (
                <section key={n} aria-label={`Set ${n}`}>
                  <h4 className="label mb-2">Set {n}</h4>
                  <ul className="space-y-3">
                    {shown
                      .filter((s) => s.set_no === n)
                      .map((s) => (
                        <ScenarioCard key={s.id} s={s} me={me} onChanged={onChanged} />
                      ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function reviewLine(s: Row): string {
  if (s.status === "draft") return s.ai_review === "fail" ? "Failed the AI review · not shown to joiners · approve it if you disagree, edit it, or reject it" : "Written by the AI · waiting for HR";
  const who = s.reviewed_by_name ?? "HR";
  const when = s.reviewed_at ? `${formatDate(s.reviewed_at.slice(0, 10))}, ${new Date(s.reviewed_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : "";
  if (s.review_source === "person") return `${s.status === "approved" ? "Approved" : "Rejected"} by ${who}${when ? ` · ${when}` : ""}${s.status === "approved" && s.ai_review === "fail" ? " · approved over the AI review" : ""}`;
  if (s.status === "approved" && s.ai_review !== "pass") return `Approved, waiting for the AI review · not shown to joiners yet`;
  if (s.review_source === "seed") return `Approved at demo setup (seed approval as ${who})${when ? ` · ${when}` : ""}`;
  return `${s.status === "approved" ? "Approved" : "Rejected"} by ${who}${when ? ` · ${when}` : ""}`;
}

function ScenarioCard({ s, me, onChanged }: { s: Row; me: Employee; onChanged: () => void }) {
  const { post } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const act = async (action: "approve" | "reject" | "edit", edit?: unknown) => {
    setBusy(action);
    setErr(null);
    try {
      await post("/api/scenarios", { actorId: me.id, id: s.id, action, edit });
      setEditing(false);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="panel p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className={`chip normal-case tracking-normal ${STATUS[s.status].cls}`}>{STATUS[s.status].label}</span>
        {s.review_source === "person" && s.status === "approved" && <span className="chip bg-ok-soft normal-case tracking-normal">Checked by HR</span>}
        {s.edited && <span className="chip bg-accent-soft normal-case tracking-normal">Edited by a person{s.edited_by_name ? ` (${s.edited_by_name})` : ""}</span>}
        {s.ai_review && (
          <span className={`chip normal-case tracking-normal ${s.ai_review === "fail" ? "bg-bad-soft" : "bg-neutral-soft"}`} title={s.ai_review_model ? `Checked by ${s.ai_review_model}` : undefined}>
            AI review: {s.ai_review === "fail" ? "failed" : "passed"}
          </span>
        )}
        <span className="meta">{reviewLine(s)}</span>
      </div>
      {s.ai_review === "fail" && s.ai_review_reason && (
        <p className="mb-2 rounded-[8px] border-l-4 border-edge bg-bad-soft px-2.5 py-1.5 text-[14px]" style={{ borderLeftColor: "var(--bad)" }}>
          <b className="font-semibold">What to fix:</b> {s.ai_review_reason.replace(/^rules: /, "")}
        </p>
      )}
      {editing ? (
        <EditForm s={s} busy={busy !== null} onCancel={() => setEditing(false)} onSave={(e) => act("edit", e)} />
      ) : (
        <>
          <p>{s.situation}</p>
          <p className="mt-1 font-semibold">{s.question}</p>
          <ol className="mt-2 space-y-1.5 text-[14px]">
            {s.options.map((o, i) => (
              <li key={i} className={`rounded-[8px] border-[1.5px] px-2.5 py-1.5 ${i === s.answer ? "border-edge bg-ok-soft" : "border-line"}`}>
                <span className="font-medium">
                  {i === s.answer && <Check className="mr-1 inline h-4 w-4 text-ok" aria-hidden />}
                  {o.text}
                  {i === s.answer && <span className="sr-only"> (correct)</span>}
                </span>
                <span className="meta block">{o.why}</span>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            {s.status !== "approved" && (
              <button type="button" className="btn-primary btn-sm" disabled={busy !== null} onClick={() => act("approve")}>
                <Check className="h-4 w-4" aria-hidden /> {busy === "approve" ? "…" : s.ai_review === "fail" ? "Approve anyway" : "Approve"}
              </button>
            )}
            {s.status !== "rejected" && (
              <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act("reject")}>
                <X className="h-4 w-4" aria-hidden /> {busy === "reject" ? "…" : "Reject"}
              </button>
            )}
            <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit
            </button>
          </div>
        </>
      )}
      {err && (
        <p className="mt-2 text-[14px] font-medium text-bad" role="alert">
          {err}
        </p>
      )}
    </li>
  );
}

function EditForm({ s, busy, onCancel, onSave }: { s: Row; busy: boolean; onCancel: () => void; onSave: (e: { situation: string; question: string; options: { text: string; why: string }[]; answer: number }) => void }) {
  const [situation, setSituation] = useState(s.situation);
  const [question, setQuestion] = useState(s.question);
  const [options, setOptions] = useState(s.options.map((o) => ({ ...o })));
  const [answer, setAnswer] = useState(s.answer);
  const set = (i: number, k: "text" | "why", v: string) => setOptions((os) => os.map((o, j) => (j === i ? { ...o, [k]: v } : o)));
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ situation, question, options, answer });
      }}
    >
      <label className="block">
        <span className="label">Situation (2–3 sentences)</span>
        <textarea className="input mt-1 min-h-20" maxLength={420} value={situation} onChange={(e) => setSituation(e.target.value)} />
      </label>
      <label className="block">
        <span className="label">Question</span>
        <input className="input mt-1" maxLength={200} value={question} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <fieldset className="space-y-2">
        <legend className="label">Options — pick the one correct answer, and give every option a one-line reason</legend>
        {options.map((o, i) => (
          <div key={i} className="rounded-[8px] border-[1.5px] border-line p-2">
            <label className="flex items-center gap-2 text-[14px] font-semibold">
              <input type="radio" name={`answer-${s.id}`} checked={answer === i} onChange={() => setAnswer(i)} /> Option {i + 1} is the correct answer
            </label>
            <input className="input mt-1" maxLength={160} value={o.text} onChange={(e) => set(i, "text", e.target.value)} aria-label={`Option ${i + 1}`} />
            <input className="input mt-1" maxLength={220} value={o.why} onChange={(e) => set(i, "why", e.target.value)} aria-label={`Why option ${i + 1} is right or wrong`} />
          </div>
        ))}
      </fieldset>
      <p className="meta">Saving marks it “Edited by a person”. It keeps its status: approve it to show it to joiners.</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
