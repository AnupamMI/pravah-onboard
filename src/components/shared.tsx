"use client";
// Pieces that appear on more than one dashboard: activity log, feedback form, task row, document viewer.
import { CheckCircle2, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { describeEvent, useData } from "@/lib/client/data";
import { diffDays } from "@/lib/dates";
import { joinerEventText, visibleEvents } from "@/lib/eventScope";
import type { DocumentRow, Employee, FeedbackKind, Snapshot } from "@/lib/types";
import { VERIFY } from "@/lib/verification";
import { forYouLine, rulesSummary, type DocSummary } from "@/lib/summary";
import { Bar, Empty, Modal, Section, ShowAll, Tag } from "./ui";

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
/**
 * Activity for this person. /api/state already sends only the events they may see (src/lib/eventScope.ts); the same
 * rule runs here again so nothing else can show. Joiners read it in the first person ("You completed …").
 */
export function ActivityPanel({ snap, me, limit = 3 }: { snap: Snapshot; me: Employee; limit?: number }) {
  const [all, setAll] = useState(false);
  const events = visibleEvents(snap, me.id);
  const joiner = me.role === "joiner";
  const shown = events.slice(0, all ? 30 : limit);
  return (
    <Section title="Activity" subtitle={joiner ? "What's happened on your plan, newest first" : me.role === "hr" ? "Every change in the app, newest first" : "What's happened on your joiners' plans, newest first"} icon={History} info={joiner ? "activityJoiner" : me.role === "hr" ? "activityHr" : "activity"}>
      {shown.length === 0 ? (
        <Empty title="No activity yet">{joiner ? "What you finish, and changes to your plan, will appear here." : "Changes to your joiners' tasks and feedback will appear here."}</Empty>
      ) : (
        <ol className="space-y-3">
          {shown.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span className="mt-2 h-2 w-2 shrink-0 rounded-full border border-edge bg-accent" aria-hidden />
              <div className="min-w-0">
                <p>{joiner ? joinerEventText(e, snap, me.id) : describeEvent(e, snap)}</p>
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

export interface ReadStats {
  /** Seconds the document was open and the page visible, this visit. */
  seconds: number;
  /** The reader scrolled to the end of the document this visit. */
  reachedEnd: boolean;
}

/**
 * Document reader. With `reading` (a knowledge check depends on this document) it shows "Read 2 of 3 sections" and
 * the reading time against the minimum; it always reports this visit's visible seconds and whether the end was reached.
 */
export function DocViewer({ doc, onClose, reading, department }: { doc: DocumentRow | null; onClose: (stats: ReadStats) => void; reading?: { seconds: number; need: number; end: boolean }; department?: string | null }) {
  if (!doc) return null;
  return <Reader key={doc.id} doc={doc} onClose={onClose} reading={reading} department={department} />;
}

/** The 2-minute summary above the full text: AI (key points quoted from the document) or the rules fallback. */
function DocSummaryPanel({ doc, department, onReadFull }: { doc: DocumentRow; department?: string | null; onReadFull: () => void }) {
  const [res, setRes] = useState<{ summary: DocSummary; cached: boolean; reason: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    // ?as= is sent only so the AI audit can record the reader's role (never their id).
    const as = new URLSearchParams(window.location.search).get("as") ?? "";
    fetch(`/api/docs/summary?id=${encodeURIComponent(doc.id)}${as ? `&actorId=${encodeURIComponent(as)}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => live && setRes(d))
      .catch(() => live && setRes({ summary: rulesSummary(doc), cached: false, reason: "Couldn't reach the server" }));
    return () => {
      live = false;
    };
  }, [doc]);
  const s = res?.summary;
  return (
    <div className="mb-5 rounded-[12px] border-2 border-edge bg-accent-soft p-4" aria-label="2-minute summary">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">2-minute summary</span>
        {s && (s.source === "llm" ? <span className="chip">AI summary · from this document only</span> : <span className="chip bg-warn-soft">First paragraphs{res?.reason ? " · AI offline" : ""}</span>)}
        {res?.cached && <span className="chip">cached</span>}
      </div>
      {!s ? (
        <div className="mt-3 space-y-2">
          <div className="h-4 w-11/12 animate-pulse rounded bg-surface-2" />
          <div className="h-4 w-9/12 animate-pulse rounded bg-surface-2" />
        </div>
      ) : (
        <>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            {s.points.map((p, i) => (
              <li key={i}>
                {p.text}
                {s.source === "llm" && <span className="meta block">Source: “{p.quote}”</span>}
              </li>
            ))}
          </ul>
          {forYouLine(s, department) && (
            <p className="mt-3">
              <b className="font-semibold">What this means for you{department ? ` in ${department}` : ""}:</b> {forYouLine(s, department)}
            </p>
          )}
        </>
      )}
      <button type="button" className="btn btn-sm mt-3" onClick={onReadFull}>
        Read the full document ↓
      </button>
    </div>
  );
}

/** Splits markdown into N groups of whole blocks (a table stays in one piece), for section-by-section progress. */
function sectionsOf(text: string, n: number): string[] {
  const blocks: string[] = [];
  for (const l of text.split("\n")) {
    if (!l.trim() || l.startsWith("# ")) continue;
    if (l.startsWith("|") && blocks.length && blocks[blocks.length - 1].startsWith("|")) blocks[blocks.length - 1] += `\n${l}`;
    else blocks.push(l);
  }
  const k = Math.max(1, Math.min(n, blocks.length));
  return Array.from({ length: k }, (_, i) => blocks.slice(Math.floor((i * blocks.length) / k), Math.floor(((i + 1) * blocks.length) / k)).join("\n"));
}

function Reader({ doc, onClose, reading, department }: { doc: DocumentRow; onClose: (stats: ReadStats) => void; reading?: { seconds: number; need: number; end: boolean }; department?: string | null }) {
  const sections = sectionsOf(doc.body, VERIFY.READ_SECTIONS);
  const [seen, setSeen] = useState<Set<number>>(() => new Set());
  const [secs, setSecs] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const fullRef = useRef<HTMLDivElement | null>(null);
  // The reading gate is about the full document: time counts once its first line has been on screen.
  const [fullStarted, setFullStarted] = useState(false);
  useEffect(() => {
    const el = fullRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setFullStarted(true));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // A section counts as read once its end has been on screen (works inside the modal's own scroll area).
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      const hit = entries.filter((e) => e.isIntersecting).map((e) => Number((e.target as HTMLElement).dataset.sec));
      if (hit.length) setSeen((s) => new Set([...s, ...hit]));
    });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  // Reading time: only while the page is visible.
  useEffect(() => {
    if (!fullStarted) return;
    const id = setInterval(() => document.visibilityState === "visible" && setSecs((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [fullStarted]);

  const total = (reading?.seconds ?? 0) + secs;
  const timeOk = !reading || total >= reading.need;
  const endOk = (reading?.end ?? false) || seen.size === sections.length;
  const mmss = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  return (
    <Modal title={doc.title} onClose={() => onClose({ seconds: secs, reachedEnd: seen.size === sections.length })}>
      <div className="mb-3"><Tag tone="accent">{doc.kind.replace("_", " ")}{doc.department ? ` · ${doc.department}` : ""}</Tag></div>
      {reading && (
        <div className="sticky -top-6 z-10 -mx-6 mb-4 border-y-[1.5px] border-line bg-raised px-6 py-2.5" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[14px]">
            <span className="font-semibold">
              {endOk ? <CheckCircle2 className="mr-1 inline h-4 w-4 text-ok" aria-hidden /> : null}Read {Math.max(seen.size, reading.end ? sections.length : 0)} of {sections.length} sections
            </span>
            <span className={`num ${timeOk ? "text-ok" : "text-fg-2"}`}>
              Reading time {mmss(Math.min(total, reading.need))} / {mmss(reading.need)}
            </span>
          </div>
          <div className="mt-1.5">
            <Bar pct={Math.round((Math.min(total, reading.need) / reading.need) * 100)} label="Reading time" height={6} />
          </div>
          <p className="meta mt-1">{endOk && timeOk ? "Done — the knowledge check is unlocked once every linked document is read." : "Take your time with the document — the check is short."}</p>
        </div>
      )}
      <DocSummaryPanel doc={doc} department={department} onReadFull={() => fullRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      <div ref={fullRef} className="label mb-2 scroll-mt-24" id={`full-${doc.id}`}>
        Full document{reading ? " — the reading time counts here" : ""}
      </div>
      {sections.map((sec, i) => (
        <div key={i}>
          <Markdown text={sec} />
          <div ref={(el) => { refs.current[i] = el; }} data-sec={i} className="h-px" aria-hidden />
        </div>
      ))}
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
        <table key={i} className="my-2 w-full text-left text-[14px]">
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
        <div className="text-[19px] leading-[26px] font-semibold">{title}</div>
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
        {msg && <span role="status" className={`text-[14px] font-semibold ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

export function FeedbackList({ snap, ids, limit = 3, kinds }: { snap: Snapshot; ids: string[]; limit?: number; kinds?: FeedbackKind[] }) {
  const [all, setAll] = useState(false);
  const list = snap.feedback.filter((f) => ids.includes(f.employee_id) && (kinds ?? FEEDBACK_LIST_KINDS).includes(f.kind) && (f.text.trim() || f.rating !== null));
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
                {f.rating !== null && <span className="num text-[14px]">{f.rating}/5</span>}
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

export const FEEDBACK_LABEL: Record<FeedbackKind, string> = {
  manager_note: "Manager note",
  buddy_note: "Buddy note",
  day30_survey: "Day-30 survey",
  day90_survey: "Day-90 survey",
  week1_checkin: "Week-1 check-in",
  day60_survey: "Day-60 survey",
  expectations: "Expectations",
  success_measures: "Success measures",
};
/** What feedback lists show by default: notes, surveys and check-ins (expectations and success measures have their own card). */
export const FEEDBACK_LIST_KINDS: FeedbackKind[] = ["manager_note", "buddy_note", "week1_checkin", "day30_survey", "day60_survey", "day90_survey"];
