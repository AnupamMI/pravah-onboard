"use client";
// "Ask HR anything, anonymously": the joiner's question box + the public FAQ, and HR's triaged queue + insights.
// The ask request carries only the question and the department — never who is asking (src/lib/anon.ts).
import { PREVIEW_NOTE } from "@/lib/preview";
import { BookOpen, Check, EyeOff, HelpCircle, Inbox, Loader2, MessageCircleQuestion, PenLine, PieChart, Search, Send, ShieldAlert, ShieldOff, Sparkles, Undo2 } from "lucide-react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { realtimeClient } from "@/lib/client/realtime";
import { useCallback, useEffect, useState } from "react";
import { isSafetyQuestion, type AnonQuestion, type RecurringQuestion } from "@/lib/anon";
import { AI_LIMITS } from "@/lib/aiUsage";
import { browserStorage, countOne, remainingToday } from "@/lib/client/anonLimit";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { ProgressButton } from "./Motion";
import { DocViewer } from "./shared";
import { InfoButton } from "./Tip";
import { Bar, Collapse, Empty, Section, ShowAll, Skeleton } from "./ui";

type AskResult =
  | { route: "safety"; safety: { title: string; text: string; routes: readonly { label: string; detail: string }[] } }
  | { route: "needs_detail"; text: string }
  | { route: "held"; text: string }
  | { route: "answered"; id: string; answer: string; citations: { docId: string; title: string }[]; mode: "llm" | "offline"; reason: string | null; cached: boolean; meToo: number | null }
  | { route: "public_answer"; reply: string; meToo: number }
  | { route: "queued"; reason: string; meToo: number | null };

const COUNTED: AskResult["route"][] = ["answered", "public_answer", "queued", "held"];

/** The question box. Used in the joiner's card and in the Ask Pravah drawer. */
export function AnonAskBox({ me, snap, autoFocus }: { me: Employee; snap: Snapshot; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<AskResult | null>(null);
  const [asked, setAsked] = useState("");
  const [sent, setSent] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [left, setLeft] = useState<number>(AI_LIMITS.ANON_PER_BROWSER);
  useEffect(() => {
    const id = setTimeout(() => setLeft(remainingToday(browserStorage())), 0);
    return () => clearTimeout(id);
  }, []);

  const ask = async () => {
    const q = text.trim();
    if (!q || busy) return;
    // Previewing another date with the time slider: no writes (this box sends without cookies, so the check is here).
    if (snap.preview && !isSafetyQuestion(q)) {
      setErr(`${PREVIEW_NOTE}.`);
      return;
    }
    // The daily limit never blocks the safety route: those questions go through (and aren't stored or counted).
    const safety = isSafetyQuestion(q);
    if (!safety && remainingToday(browserStorage()) <= 0) {
      setErr(`You've asked ${AI_LIMITS.ANON_PER_BROWSER} anonymous questions today — the daily limit, to keep the box useful for everyone. Try again tomorrow, or browse the answered questions.`);
      return;
    }
    setBusy(true);
    setErr(null);
    setRes(null);
    setSent(false);
    try {
      // Deliberately a plain fetch with ONLY these two fields: no actorId, no tab id (the shared `post` adds one).
      // no-referrer: the page URL carries ?as=<who you are>, and a default Referer header would send it along.
      const r = await fetch("/api/questions/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q, department: me.department }), referrerPolicy: "no-referrer", credentials: "omit" });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error ?? r.statusText);
      const result = json.result as AskResult;
      setRes(result);
      setAsked(q);
      if (COUNTED.includes(result.route)) {
        countOne(browserStorage());
        setLeft(remainingToday(browserStorage()));
      }
      if (result.route !== "needs_detail") setText(""); // keep it so they can add detail
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const escalate = async (id: string) => {
    if (snap.preview) return setErr(`${PREVIEW_NOTE}.`);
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
          <b className="font-semibold">Your name, email and account are never stored with your question</b> — HR sees only the text (and your department, if 3 or more joiners share it). <InfoButton k="anon_questions" />
        </span>
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <label className="sr-only" htmlFor={`anon-${autoFocus ? "drawer" : "card"}`}>
          Your anonymous question
        </label>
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
          <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />} Ask anonymously
          </button>
          <span className="meta">
            {left} of {AI_LIMITS.ANON_PER_BROWSER} left today
          </span>
        </div>
        <p className="meta">The documents answer first. Anything they don&apos;t cover goes to HR, who reply here for everyone.</p>
      </form>
      {err && (
        <p className="text-[14px] font-medium text-bad" role="alert">
          {err}
        </p>
      )}

      {res?.route === "answered" && (
        <div className="space-y-2 rounded-[12px] border-2 border-edge bg-raised p-3.5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">Answer from the documents</span>
            {res.mode === "offline" ? (
              <span className="chip bg-warn-soft">{/daily limit/i.test(res.reason ?? "") ? "AI offline — daily limit" : "AI offline · quoted from the documents"}</span>
            ) : (
              <span className="chip bg-ok-soft">
                <Sparkles className="h-3 w-3" aria-hidden /> AI
              </span>
            )}
            {res.cached && <span className="chip bg-surface-2">cached</span>}
          </div>
          <p className="meta">You asked: “{asked}”{res.meToo ? ` · ${res.meToo} people have asked this` : ""}</p>
          <p>{res.answer}</p>
          <div className="flex flex-wrap items-center gap-1.5 border-t-[1.5px] border-line pt-2">
            <span className="label">Sources</span>
            {res.citations.map((c) => (
              <button key={c.docId} type="button" onClick={() => setDocId(c.docId)} className="chip bg-accent-soft normal-case tracking-normal">
                <BookOpen className="h-3 w-3" aria-hidden /> {c.title}
              </button>
            ))}
          </div>
          <p className="meta">Only you see this answer — HR wasn&apos;t involved.</p>
          {sent ? (
            <p className="text-[14px] font-semibold text-ok">Sent to HR anonymously. Their reply will appear under “Answered questions”.</p>
          ) : (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => escalate(res.id)}>
              Not what I needed — send it to HR anonymously
            </button>
          )}
        </div>
      )}
      {res?.route === "public_answer" && (
        <div className="space-y-2 rounded-[12px] border-2 border-edge bg-raised p-3.5" aria-live="polite">
          <div className="label">Already answered by HR</div>
          <p className="meta">Someone asked this before — you&apos;re one of {res.meToo}.</p>
          <p>{res.reply}</p>
        </div>
      )}
      {res?.route === "queued" && (
        <div className="rounded-[12px] border-2 border-edge bg-ok-soft p-3.5" aria-live="polite">
          <div className="font-semibold">Sent to HR anonymously</div>
          <p className="mt-1 text-[14px]">
            {res.meToo ? `It's already with HR — we added your “Me too” (${res.meToo} people asked this). ` : `The documents don't settle “${asked}” (${res.reason}), so it's in HR's queue with no name attached. `}
            When HR replies, the answer appears under “Answered questions” for every joiner.
          </p>
        </div>
      )}
      {res?.route === "needs_detail" && (
        <div className="rounded-[12px] border-2 border-edge bg-surface-2 p-3.5" aria-live="polite">
          <div className="flex items-center gap-2 font-semibold">
            <MessageCircleQuestion className="h-4 w-4" aria-hidden /> A little more detail?
          </div>
          <p className="mt-1 text-[14px]">{res.text}</p>
        </div>
      )}
      {res?.route === "held" && (
        <div className="rounded-[12px] border-2 border-edge bg-surface-2 p-3.5" aria-live="polite">
          <div className="font-semibold">Held for review</div>
          <p className="mt-1 text-[14px]">{res.text}</p>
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
              <p className="meta mt-1.5 pl-6">
                HR replied {formatDate(f.replied_at)}
                {f.department ? ` · asked in ${f.department}` : ""}
              </p>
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
type Row = Omit<AnonQuestion, "board_queue">;
interface Insights {
  total: number;
  answeredByDocs: number;
  sentToHr: number;
  publicAnswers: number;
  held: number;
  topics: { id: string; label: string; count: number; byDocs: number }[];
}
type HrData = { pending: Row[]; held: Row[]; answered: Row[]; hidden: Row[]; aiAnswered: number; recurring: RecurringQuestion[]; insights: Insights };

/**
 * HR's queue data. Not part of the shared snapshot (unanswered questions never go to every browser): fetched with
 * HR's id. Live: a Realtime broadcast ping from the anon_questions table (a statement trigger, no row data) triggers
 * a refetch; without Supabase (in-memory demo) it polls every 5 s like the rest of the app.
 */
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
  const lastEvent = snap.stamp ?? snap.events[0]?.id;
  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load, lastEvent, snap.today]);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const live = snap.mode === "supabase" && !!url && !!key;
  useEffect(() => {
    if (!live) {
      const id = setInterval(load, 5000);
      return () => clearInterval(id);
    }
    let t: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    void realtimeClient(url!, key!).then((c) => {
      if (gone) return;
      client = c;
      channel = c
        .channel("anon-questions", { config: { private: false } })
        .on("broadcast", { event: "changed" }, () => {
          clearTimeout(t);
          t = setTimeout(load, 150);
        })
        .subscribe();
    });
    return () => {
      gone = true;
      clearTimeout(t);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [live, url, key, load]);
  return { data, err, reload: load };
}

type Tab = "pending" | "held" | "answered" | "hidden";

export function HrAnonQuestions({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { data, err, reload } = useHrQuestions(snap, me);
  const { post } = useData();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("pending");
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
  const tabs: { key: Tab; label: string; n: number }[] = data
    ? [
        { key: "pending", label: "Needs HR", n: data.pending.length },
        { key: "held", label: "Held", n: data.held.length },
        { key: "answered", label: "Answered", n: data.answered.length },
        { key: "hidden", label: "Hidden", n: data.hidden.length },
      ]
    : [];

  return (
    <>
      <Section title="Anonymous questions" subtitle="Answer what the documents can't — nothing goes public without you" icon={Inbox} info="anon_questions" id="anonymous-questions">
        {!data ? (
          err ? (
            <p className="text-[14px] font-medium text-bad" role="alert">
              {err}
            </p>
          ) : (
            <Skeleton rows={3} className="h-20" />
          )
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Anonymous questions">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`btn btn-sm ${tab === t.key ? "bg-accent-soft" : ""}`}>
                  {t.label} <span className="num">{t.n}</span>
                </button>
              ))}
            </div>

            {tab === "pending" &&
              (data.pending.length === 0 ? (
                <Empty title="Nothing needs you right now">Questions the documents can&apos;t answer land here with the reason and a draft reply.</Empty>
              ) : (
                <ul className="space-y-2">
                  {data.pending.map((q) => {
                    const draft = drafts[q.id] ?? q.draft_reply ?? "";
                    const placeholder = /\[add [^\]]*\]/i.test(draft);
                    const replyId = `anon-reply-${q.id}`;
                    return (
                      <AnonRow
                        key={q.id}
                        q={q}
                        meta={askedLine(q)}
                        status={
                          <span className="chip bg-warn-soft normal-case tracking-normal">
                            Needs a reply{(q.me_too ?? 1) > 1 ? ` · ${q.me_too} asked` : ""}
                          </span>
                        }
                        action={(open) => (
                          <button type="button" className="btn-primary btn-sm" onClick={() => open(replyId)}>
                            <PenLine className="h-4 w-4" aria-hidden /> Write reply
                          </button>
                        )}
                      >
                        <p className="text-[14px] text-fg-2">
                          <b className="font-semibold text-fg">Why it came to you:</b> {plainReason(q.triage_reason)}
                          {(q.me_too ?? 1) > 1 && <> · {q.me_too} joiners asked the same thing (merged)</>}
                          {!q.department && <> · Department hidden — fewer than 3 joiners share it, so it could point to someone.</>}
                        </p>
                        <label className="block">
                          <span className="label">{q.draft_reply ? "AI draft — edit, then approve" : "Public reply"}</span>
                          <textarea id={replyId} className="input mt-1 min-h-[88px]" maxLength={1500} placeholder="Write a public reply — every joiner will see it" value={draft} onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))} />
                        </label>
                        {placeholder && <p className="meta">Fill in the [add …] part before publishing.</p>}
                        <div className="flex flex-wrap gap-2">
                          <ProgressButton className="btn-primary btn-sm" busy={busy === q.id} failed={!!err} disabled={busy !== null || draft.trim().length < 10 || placeholder} onClick={() => act(q.id, "/api/questions/reply", { reply: draft })} icon={<Check className="h-4 w-4" aria-hidden />} srDone="Reply published">
                            Approve &amp; publish
                          </ProgressButton>
                          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/moderate", { action: "hide" })}>
                            <EyeOff className="h-4 w-4" aria-hidden /> Hide
                          </button>
                          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/moderate", { action: "spam" })}>
                            <ShieldOff className="h-4 w-4" aria-hidden /> Mark as spam
                          </button>
                        </div>
                      </AnonRow>
                    );
                  })}
                </ul>
              ))}

            {tab === "held" &&
              (data.held.length === 0 ? (
                <Empty title="Nothing held">Spam and abusive questions are held here — never shown to joiners.</Empty>
              ) : (
                <ul className="space-y-2">
                  {data.held.map((q) => (
                    <AnonRow
                      key={q.id}
                      q={q}
                      meta={`Held: ${q.triage_reason === "spam" ? "looks like spam" : q.triage_reason === "abuse" ? "abusive language" : (q.triage_reason ?? "spam or abuse")} · ${formatDate(q.created_at)}`}
                      status={<span className="chip bg-neutral-soft normal-case tracking-normal">Held</span>}
                      action={() => (
                        <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/moderate", { action: "restore" })}>
                          <Undo2 className="h-4 w-4" aria-hidden /> Not spam — restore
                        </button>
                      )}
                    />
                  ))}
                </ul>
              ))}

            {tab === "answered" &&
              (data.answered.length === 0 ? (
                <Empty title="No public answers yet">Approved replies appear here and in every joiner&apos;s FAQ.</Empty>
              ) : (
                <ul className="space-y-2">
                  {data.answered.map((q) => (
                    <AnonRow
                      key={q.id}
                      q={q}
                      meta={askedLine(q)}
                      status={
                        <span className="chip bg-ok-soft normal-case tracking-normal">
                          Answered{(q.me_too ?? 1) > 1 ? ` · ${q.me_too} asked` : ""}
                        </span>
                      }
                      action={() => (
                        <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/moderate", { action: "hide" })}>
                          <EyeOff className="h-4 w-4" aria-hidden /> Hide
                        </button>
                      )}
                    >
                      <p className="text-fg-2">
                        <b className="font-semibold text-fg">Public reply:</b> {q.reply}
                      </p>
                    </AnonRow>
                  ))}
                </ul>
              ))}

            {tab === "hidden" &&
              (data.hidden.length === 0 ? (
                <Empty title="Nothing hidden">Hidden questions stay out of the FAQ and the insights.</Empty>
              ) : (
                <ul className="space-y-2">
                  {data.hidden.map((q) => (
                    <AnonRow
                      key={q.id}
                      q={q}
                      meta={askedLine(q)}
                      status={<span className="chip bg-neutral-soft normal-case tracking-normal">Hidden</span>}
                      action={() => (
                        <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(q.id, "/api/questions/moderate", { action: "restore" })}>
                          <Undo2 className="h-4 w-4" aria-hidden /> Restore
                        </button>
                      )}
                    />
                  ))}
                </ul>
              ))}
            {actionErr && (
              <p className="text-[14px] font-medium text-bad" role="alert">
                {actionErr}
              </p>
            )}
            <p className="meta">No names are ever stored. Open a question to see the draft and why it came to you.</p>
          </div>
        )}
      </Section>

      <Section title="Question insights" subtitle="What joiners ask anonymously, grouped by topic" icon={PieChart} info="question_insights" id="question-insights">
        {!data ? (
          <Skeleton rows={4} className="h-8" />
        ) : data.insights.total === 0 ? (
          <Empty title="No questions yet">Topic counts appear as soon as joiners start asking.</Empty>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Asked" value={data.insights.total} />
              <Stat label="By documents" value={data.insights.answeredByDocs} />
              <Stat label="Sent to HR" value={data.insights.sentToHr} />
              <Stat label="Held" value={data.insights.held} />
            </div>
            <ul className="space-y-3">
              {data.insights.topics.map((t) => (
                <li key={t.id}>
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <span className="font-semibold">{t.label}</span>
                    <span className="meta num">
                      {t.count}
                      {t.byDocs ? ` · ${t.byDocs} by documents` : ""}
                    </span>
                  </div>
                  <Bar pct={Math.round((t.count / data.insights.topics[0].count) * 100)} label={`${t.label}: ${t.count}`} />
                </li>
              ))}
            </ul>
            {data.recurring.length > 0 && (
              <div>
                <div className="label mb-2">Top recurring</div>
                <ul className="space-y-1.5">
                  {data.recurring.slice(0, 2).map((g) => (
                    <li key={g.ids.join()} className="text-[14px]">
                      <b>×{g.count}</b> “{g.sample}”
                      {g.gap && <span className="meta"> — {g.gap.doc ? `possible document gap: ${g.gap.doc}` : "no document covers this"}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Section>
    </>
  );
}

/** "not covered by any document" → "not in any document" — the Helpdesk's reason, in plain words. */
export function plainReason(r: string | null | undefined): string {
  if (!r || r === "not covered by any document") return "not in any document";
  if (/^ambiguous/.test(r)) return "the documents don't settle it";
  if (r === "depends on personal situation") return "depends on the person's situation";
  return r;
}

/** "Asked 18 Dec · not in any document · Engineering" — no tool names, no "rules". */
export function askedLine(q: Pick<Row, "created_at" | "triage_reason" | "department" | "status">): string {
  const reason = q.status === "pending" ? ` · ${plainReason(q.triage_reason)}` : "";
  return `Asked ${formatDate(q.created_at)}${reason} · ${q.department ?? "department hidden"}`;
}

/** One compact row: the question on one line, its status and the main action; the rest opens below (click or Enter). */
function AnonRow({ q, meta, status, action, children }: { q: Row; meta: string; status: React.ReactNode; action: (open: (focusId?: string) => void) => React.ReactNode; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const detailsId = `anon-q-${q.id}`;
  const openTo = (focusId?: string) => {
    setOpen(true);
    if (focusId) setTimeout(() => document.getElementById(focusId)?.focus(), 0);
  };
  const toggle = () => children && setOpen((o) => !o);
  return (
    <li className={`rounded-[10px] border-[1.5px] bg-raised ${open ? "border-edge" : "border-line"}`}>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 ${children ? "cursor-pointer" : ""}`} onClick={(e) => !(e.target instanceof Element && e.target.closest("button, a, input, textarea, label")) && toggle()}>
        {children ? (
          <button type="button" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5 rounded text-left" aria-expanded={open} aria-controls={detailsId} onClick={toggle}>
            <AnonRowText q={q} meta={meta} open={open} />
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
            <AnonRowText q={q} meta={meta} open />
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {status}
          {action(openTo)}
        </span>
      </div>
      {children && (
        <Collapse open={open}>
          <div id={detailsId} className="space-y-3 border-t-[1.5px] border-line px-3 pt-3 pb-3">
            {children}
          </div>
        </Collapse>
      )}
    </li>
  );
}

function AnonRowText({ q, meta, open }: { q: Row; meta: string; open: boolean }) {
  return (
    <>
      <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
      <span className="min-w-0">
        <span className={`leading-snug font-semibold ${open ? "block" : "line-clamp-1"}`}>“{q.question}”</span>
        <span className="meta mt-0.5 block">{meta}</span>
      </span>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="panel p-3">
      <div className="num text-[26px] leading-none">{value}</div>
      <div className="meta mt-1">{label}</div>
    </div>
  );
}
