"use client";
// Functional Business Overview: the source document, its 2-minute summary and (for the joiner) the knowledge check
// whose pass verifies the activity. HR sees the same page in Tools, with "Summarise with AI".
import { Building2, Check, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import type { Employee, Snapshot } from "@/lib/types";
import { SourceTag } from "./Briefs";
import { Collapse, Section, Skeleton, Tag } from "./ui";

type View = {
  doc: { id: string; title: string; body: string; owner: string | null };
  summary: { text: string; source: "llm" | "rules"; review: string | null };
  task: { id: string; status: string; verified: boolean; due: string } | null;
  canTake: boolean;
  passMarkPct: number;
};
type Q = { id: string; q: string; options: string[] };
type Started = { attemptId: string; questions: Q[]; passMarkPct: number; source: string };
type Result = { score: number; total: number; passed: boolean; passMarkPct: number };

export function BusinessOverview({ snap, me, joinerCard = false }: { snap: Snapshot; me: Employee; joinerCard?: boolean }) {
  const { post, notify } = useData();
  const [view, setView] = useState<View | null>(null);
  const [doc, setDoc] = useState(false);
  const [quiz, setQuiz] = useState<Started | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    post<View>("/api/business-overview", { actorId: me.id, action: "view" }, { read: true })
      .then((v) => live && setView(v))
      .catch(() => live && setView(null));
    return () => {
      live = false;
    };
  }, [post, me.id, snap.stamp]);
  if (joinerCard && (!view || !view.task)) return null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  const summarise = () => run(async () => setView(await post<View>("/api/business-overview", { actorId: me.id, action: "summarise" })));
  const start = () =>
    run(async () => {
      const s = await post<Started>("/api/business-overview", { actorId: me.id, action: "start" });
      setQuiz(s);
      setAnswers(s.questions.map(() => null));
      setResult(null);
    });
  const submit = () =>
    run(async () => {
      const r = await post<Result>("/api/business-overview", { actorId: me.id, action: "submit", attemptId: quiz!.attemptId, answers });
      setResult(r);
      setQuiz(null);
      if (r.passed) {
        notify("Business overview check passed — the activity is verified", "verified");
        setView((v) => (v ? { ...v, canTake: false, task: v.task ? { ...v.task, status: "completed", verified: true } : null } : v));
      }
    });
  return (
    <Section title={joinerCard ? "Functional Business Overview" : "Business overview"} subtitle="How the business and products fit together, in 2 minutes" icon={Building2}>
      {!view ? (
        <Skeleton rows={3} className="h-8" />
      ) : (
        <div className="space-y-3 text-[14px]" data-business-overview>
          <p className="font-semibold">{view.doc.title}</p>
          <div className="whitespace-pre-line rounded-[10px] border-l-4 border-edge bg-surface px-3 py-2" data-overview-summary>
            {view.summary.text}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SourceTag source={view.summary.source} reason={view.summary.review} />
            {view.summary.source === "llm" && view.summary.review && <span className="meta">{view.summary.review}</span>}
            {view.summary.source === "rules" && (
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void summarise()}>
                <Sparkles className="h-4 w-4" aria-hidden /> Summarise with AI
              </button>
            )}
            <button type="button" className="btn btn-sm" aria-expanded={doc} onClick={() => setDoc((d) => !d)}>
              {doc ? "Hide the document" : "Read the full document"}
            </button>
          </div>
          <Collapse open={doc}>
            <div className="whitespace-pre-line rounded-[10px] border-2 border-line p-3 text-fg-2">{view.doc.body.replace(/\*\*/g, "")}</div>
          </Collapse>
          {view.task && (
            <div className="border-t-[1.5px] border-line pt-3">
              {view.task.status === "completed" ? (
                <Tag tone="ok">
                  <Check className="inline h-3.5 w-3.5" aria-hidden /> {view.task.verified ? "Verified by the knowledge check" : "Completed"}
                </Tag>
              ) : quiz ? (
                <div className="space-y-3" data-overview-quiz>
                  {quiz.questions.map((q, i) => (
                    <fieldset key={q.id}>
                      <legend className="font-semibold">
                        {i + 1}. {q.q}
                      </legend>
                      {q.options.map((o, k) => (
                        <label key={k} className="flex items-center gap-2">
                          <input type="radio" name={q.id} checked={answers[i] === k} onChange={() => setAnswers((a) => a.map((x, j) => (j === i ? k : x)))} /> {o}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                  <button type="button" className="btn-primary btn-sm" disabled={busy || answers.some((a) => a === null)} onClick={() => void submit()}>
                    Check my answers
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn-primary btn-sm" disabled={busy || !view.canTake} onClick={() => void start()}>
                    Take the knowledge check
                  </button>
                  <span className="meta">Pass mark {view.passMarkPct}%: passing verifies this activity.</span>
                  {result && !result.passed && (
                    <span className="text-bad">
                      {result.score}/{result.total} — not passed yet; read the summary and try again.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
