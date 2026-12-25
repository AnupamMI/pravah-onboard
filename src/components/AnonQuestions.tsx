"use client";
// "Ask HR anything, anonymously": the joiner's question box + the public FAQ, and HR's queue + recurring groups.
// The ask request carries only the question and the department — never who is asking (src/lib/anon.ts).
import { BookOpen, EyeOff, HelpCircle, Inbox, Loader2, Repeat, Search, Send, ShieldAlert, Sparkles, Undo2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AnonQuestion, RecurringQuestion } from "@/lib/anon";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { DocViewer } from "./shared";
import { InfoButton } from "./Tip";
import { Empty, Section, ShowAll } from "./ui";

type AskResult =
  | { route: "safety"; safety: { title: string; text: string; routes: readonly { label: string; detail: string }[] } }
  | { route: "answered"; id: string; answer: string; citations: { docId: string; title: string }[]; mode: "llm" | "offline"; reason: string | null }
  | { route: "queued" };

/** The question box. Used in the joiner's card and in the Ask Pravah drawer. */
export function AnonAskBox({ me, snap, autoFocus }: { me: Employee; snap: Snapshot; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<AskResult | null>(null);
  const [asked, setAsked] = useState("");
  const [sent, setSent] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);

  const ask = async () => {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setErr(null);
    setRes(null);
    setSent(false);
    try {
      // Deliberately a plain fetch with ONLY these two fields: no actorId, no tab id (the shared `post` adds one).
      const r = await fetch("/api/questions/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q, department: me.department }) });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? r.statusText);
      setRes(json.result as AskResult);
      setAsked(q);
      setText("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const escalate = async (id: string) => {
    setBusy(true);
    try {
      await fetch("/api/questions/escalate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
      setSent(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-[10px] border-[1.5px] border-line bg-raised px-3 py-2 text-[14px]">
        <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
        <span>
          <b className="font-semibold">Your name is never stored.</b> Not your name, email, session or IP — your browser doesn&apos;t even send who you are. <InfoButton k="anon_questions" />
        </span>
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <label className="sr-only" htmlFor={`anon-${autoFocus ? "drawer" : "card"}`}>Your anonymous question</label>
        <textarea
          id={`anon-${autoFocus ? "drawer" : "card"}`}
          autoFocus={autoFocus}
          className="input min-h-[88px] resize-y"
          maxLength={500}
          placeholder="e.g. Can I work from home in my first month?"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-primary" disabled={busy || text.trim().length < 8}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />} Ask anonymously
          </button>
          <span className="meta">The documents answer first; anything else goes to HR without your name.</span>
        </div>
      </form>
      {err && <p className="text-[14px] font-medium text-bad" role="alert">{err}</p>}

      {res?.route === "answered" && (
        <div className="space-y-2 rounded-[12px] border-2 border-edge bg-raised p-3.5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">Answer from the documents</span>
            {res.mode === "offline" ? <span className="chip bg-warn-soft">AI offline · quoted from the documents</span> : <span className="chip bg-ok-soft"><Sparkles className="h-3 w-3" aria-hidden /> AI</span>}
          </div>
          <p className="meta">You asked: “{asked}”</p>
          <p>{res.answer}</p>
          <div className="flex flex-wrap items-center gap-1.5 border-t-[1.5px] border-line pt-2">
            <span className="label">Sources</span>
            {res.citations.map((c) => (
              <button key={c.docId} type="button" onClick={() => setDocId(c.docId)} className="chip bg-accent-soft normal-case tracking-normal">
                <BookOpen className="h-3 w-3" aria-hidden /> {c.title}
              </button>
            ))}
          </div>
          {sent ? (
            <p className="text-[14px] font-semibold text-ok">Sent to HR anonymously. Their reply will appear under “Answered questions”.</p>
          ) : (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => escalate(res.id)}>
              Not what I needed — send it to HR anonymously
            </button>
          )}
        </div>
      )}
      {res?.route === "queued" && (
        <div className="rounded-[12px] border-2 border-edge bg-ok-soft p-3.5" aria-live="polite">
          <div className="font-semibold">Sent to HR anonymously</div>
          <p className="mt-1 text-[14px]">The documents don&apos;t cover “{asked}”, so it&apos;s in HR&apos;s queue — with no name attached. When HR replies, the answer appears under “Answered questions” for every joiner.</p>
        </div>
      )}
      {res?.route === "safety" && (
        <div className="space-y-2 rounded-[12px] border-2 border-edge bg-warn-soft p-3.5" role="alert">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldAlert className="h-4 w-4" aria-hidden /> {res.safety.title}
          </div>
          <p className="text-[14px]">{res.safety.text}</p>
          <ul className="space-y-1.5">
            {res.safety.routes.map((r) => (
              <li key={r.label} className="text-[14px]">
                <b className="font-semibold">{r.label}:</b> {r.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      <DocViewer doc={snap.documents.find((d) => d.id === docId) ?? null} onClose={() => setDocId(null)} />
    </div>
  );
}

/** Answered questions: the FAQ that grows as HR replies. */
export function FaqList({ snap, limit = 3 }: { snap: Snapshot; limit?: number }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const match = snap.faq.filter((f) => !q.trim() || `${f.question} ${f.reply}`.toLowerCase().includes(q.trim().toLowerCase()));
  const shown = all ? match : match.slice(0, limit);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label">Answered questions</span>
        <span className="meta num">· {snap.faq.length}</span>
      </div>
      {snap.faq.length > limit && (
        <label className="relative block">
          <span className="sr-only">Search answered questions</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-2" aria-hidden />
          <input className="input pl-9" placeholder="Search answered questions…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      )}
      {shown.length === 0 ? (
        <Empty title={snap.faq.length ? `Nothing matches “${q}”` : "No answered questions yet"}>When HR answers an anonymous question, it shows here for every joiner.</Empty>
      ) : (
        <ul className="space-y-3">
          {shown.map((f) => (
            <li key={f.id} className="panel p-3.5">
              <div className="flex gap-2 font-semibold">
                <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
                {f.question}
              </div>
              <p className="mt-1.5 pl-6 text-fg-2">{f.reply}</p>
              <p className="meta mt-1.5 pl-6">HR replied {formatDate(f.replied_at)}{f.department ? ` · asked in ${f.department}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
      <ShowAll total={match.length} shown={limit} open={all} onToggle={() => setAll((a) => !a)} />
    </div>
  );
}

export function AnonCard({ snap, me, className }: { snap: Snapshot; me: Employee; className?: string }) {
  return (
    <Section title="Ask HR anything, anonymously" subtitle="No name attached — the documents answer first, HR answers the rest publicly" icon={EyeOff} info="anon_questions" className={className} id="ask-hr">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
        <AnonAskBox me={me} snap={snap} />
        <FaqList snap={snap} />
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ HR
type HrData = { pending: AnonQuestion[]; answered: AnonQuestion[]; hidden: AnonQuestion[]; aiAnswered: number; recurring: RecurringQuestion[] };

/** HR's queue data. Not part of the shared snapshot (unanswered questions never go to every browser): fetched with
 * HR's id, refreshed when anything changes and every 15 s. */
function useHrQuestions(snap: Snapshot, me: Employee) {
  const [data, setData] = useState<HrData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/questions?actorId=${encodeURIComponent(me.id)}`, { cache: "no-store" });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? r.statusText);
      setData(json.result as HrData);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [me.id]);
  const lastEvent = snap.events[0]?.id;
  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, lastEvent, snap.today]);
  return { data, err, reload: load };
}

export function HrAnonQuestions({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { data, err, reload } = useHrQuestions(snap, me);
  const { post } = useData();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const act = async (id: string, url: string, body: Record<string, unknown>) => {
    setBusy(id);
    setActionErr(null);
    try {
      await post(url, { actorId: me.id, id, ...body });
      await reload();
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Section title="Anonymous questions" subtitle="Questions the documents couldn't answer — your reply is published to every joiner" icon={Inbox} info="anon_questions" id="anonymous-questions">
        {!data ? (
          err ? <p className="text-[14px] font-medium text-bad" role="alert">{err}</p> : <QueueSkeleton />
        ) : (
          <div className="space-y-4">
            <p className="meta">
              {data.pending.length} waiting · {data.answered.length} answered in the FAQ · {data.aiAnswered} answered by the documents · no names are ever stored
            </p>
            {data.pending.length === 0 ? (
              <Empty title="No questions waiting">New anonymous questions the documents can&apos;t answer show up here.</Empty>
            ) : (
              <ul className="space-y-3">
                {data.pending.map((q) => (
                  <li key={q.id} className="panel space-y-2 p-3.5">
                    <div className="font-semibold">“{q.question}”</div>
                    <div className="meta">Asked {formatDate(q.created_at)}{q.department ? ` · ${q.department}` : " · department withheld (fewer than 3 joiners)"}</div>
                    <label className="block">
                      <span className="sr-only">Public reply</span>
                      <textarea className="input min-h-[72px]" maxLength={1500} placeholder="Write a public reply — every joiner will see it" value={drafts[q.id] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-primary btn-sm" disabled={busy !== null || (drafts[q.id] ?? "").trim().length < 10} onClick={() => act(q.id, "/api/questions/reply", { reply: drafts[q.id] })}>
                        <Send className="h-4 w-4" aria-hidden /> {busy === q.id ? "Publishing…" : "Publish reply"}
                      </button>
                      <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/hide", { hidden: true })}>
                        <EyeOff className="h-4 w-4" aria-hidden /> Hide
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {data.hidden.length > 0 && (
              <div>
                <button type="button" className="btn btn-sm" aria-expanded={showHidden} onClick={() => setShowHidden((s) => !s)}>
                  {showHidden ? "Hide the hidden list" : `Hidden (${data.hidden.length})`}
                </button>
                {showHidden && (
                  <ul className="mt-2 space-y-2">
                    {data.hidden.map((q) => (
                      <li key={q.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border-[1.5px] border-dashed border-line px-3 py-2">
                        <span className="min-w-0 flex-1 text-fg-2">“{q.question}”</span>
                        <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/hide", { hidden: false })}>
                          <Undo2 className="h-4 w-4" aria-hidden /> Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {actionErr && <p className="text-[14px] font-medium text-bad" role="alert">{actionErr}</p>}
          </div>
        )}
      </Section>
      <Section title="Recurring questions" subtitle="Anonymous questions that keep coming up, and where a document may be missing" icon={Repeat} info="recurring_questions" id="recurring-questions">
        {!data ? (
          <QueueSkeleton rows={2} />
        ) : data.recurring.length === 0 ? (
          <Empty title="Nothing recurring yet">When two or more anonymous questions ask the same thing, they&apos;re grouped here.</Empty>
        ) : (
          <ul className="space-y-3">
            {data.recurring.map((g) => (
              <li key={g.ids.join()} className="panel flex flex-wrap items-start gap-3 p-3.5">
                <span className="num grid h-10 min-w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft px-2 text-lg" aria-label={`asked ${g.count} times`}>
                  ×{g.count}
                </span>
                <span className="min-w-[12rem] flex-1">
                  <span className="block font-semibold">“{g.sample}”</span>
                  <span className="meta block">
                    {g.count} similar questions · {g.unanswered} not answered by the documents
                  </span>
                  {g.gap && (
                    <span className="chip mt-1.5 max-w-full whitespace-normal bg-warn-soft normal-case tracking-normal">
                      Possible document gap: {g.gap.doc ?? "no document covers this"}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function QueueSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-16 rounded-[10px]" />
      ))}
    </div>
  );
}
