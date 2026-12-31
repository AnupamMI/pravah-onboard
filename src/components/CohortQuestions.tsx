"use client";
// Week-4 CEO cohort questions: the joiner's anonymous question box (when they're in the cohort), and HR's view for the
// CEO — themes with counts, no names.
import { Megaphone, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { SourceTag } from "./Briefs";
import { Empty, Section, Skeleton } from "./ui";

type Theme = { label: string; count: number; questions: string[] };
type View = { session: { id: string; date: string; title: string }; canAsk: boolean; total: number; themes: Theme[] | null; source: "llm" | "rules" | null; reason: string | null };

function useCohort(me: Employee, stamp: string | null | undefined) {
  const { post } = useData();
  const [view, setView] = useState<View | null>(null);
  useEffect(() => {
    let live = true;
    post<View>("/api/cohort", { actorId: me.id, action: "view" }, { read: true })
      .then((v) => live && setView(v))
      .catch(() => live && setView(null));
    return () => {
      live = false;
    };
  }, [post, me.id, stamp]);
  return [view, setView] as const;
}

/** Joiner: only shown while their Week-4 Cohort activity is open. */
export function CohortAsk({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post, notify } = useData();
  const [view, setView] = useCohort(me, snap.stamp);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (!view?.canAsk) return null;
  const ask = async () => {
    setBusy(true);
    try {
      const r = await post<{ total: number }>("/api/cohort", { actorId: me.id, action: "ask", question: text });
      setText("");
      setView({ ...view, total: r.total });
      notify("Question sent anonymously — no name is stored with it", "verified");
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Questions for the CEO" subtitle="Ask anonymously before your Week-4 cohort session" icon={Megaphone}>
      <p className="text-[14px] text-fg-2">
        {view.session.title}, {formatDate(view.session.date)}. Your question is stored without your name; the CEO sees themes and counts. {view.total} question{view.total === 1 ? "" : "s"} in so far.
      </p>
      <textarea className="input mt-2 min-h-20 text-[14px]" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question for the CEO" placeholder="What would you like to ask?" />
      <button type="button" className="btn-primary btn-sm mt-2" disabled={busy || text.trim().length < 5} onClick={() => void ask()}>
        Send anonymously
      </button>
    </Section>
  );
}

/** HR (for the CEO): themes with counts. */
export function CohortThemes({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post, notify } = useData();
  const [view, setView] = useCohort(me, snap.stamp);
  const [busy, setBusy] = useState(false);
  const group = async () => {
    setBusy(true);
    try {
      setView(await post<View>("/api/cohort", { actorId: me.id, action: "group" }));
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="CEO cohort questions" subtitle="Anonymous questions for the Week-4 CEO session, by theme" icon={Megaphone}>
      {!view ? (
        <Skeleton rows={3} className="h-8" />
      ) : !view.total ? (
        <Empty title="No questions yet" />
      ) : (
        <>
          <p className="text-[14px] text-fg-2">
            {view.session.title}, {formatDate(view.session.date)} · {view.total} question{view.total === 1 ? "" : "s"}, no names stored.
          </p>
          <ul className="mt-3 space-y-3" data-cohort-themes>
            {(view.themes ?? []).map((t) => (
              <li key={t.label}>
                <b className="font-semibold" data-theme>
                  {t.label} ({t.count})
                </b>
                <ul className="mt-1 list-disc pl-5 text-[14px] text-fg-2">
                  {t.questions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t-[1.5px] border-line pt-3">
            {view.source && <SourceTag source={view.source} reason={view.reason ?? (view.source === "rules" ? "Keyword grouping" : null)} />}
            <span className="meta">{view.source === "llm" ? "Grouped by the AI; counts computed in code." : "Grouped by keywords."}</span>
            <button type="button" className="btn btn-sm ml-auto" disabled={busy} onClick={() => void group()}>
              <Sparkles className="h-4 w-4" aria-hidden /> Group with AI
            </button>
          </div>
        </>
      )}
    </Section>
  );
}
