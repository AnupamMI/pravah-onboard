"use client";
// HR: "Content gaps" (documents that may be unclear + recurring anonymous questions) and "AI usage".
import { FileWarning, Repeat } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { RecurringQuestion } from "@/lib/anon";
import type { UnclearDoc } from "@/lib/docQuality";
import type { Employee, Snapshot } from "@/lib/types";
import { Bar, Empty, Section, Skeleton } from "./ui";

function useHrFetch<T>(url: string, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(url, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      setData(j.result as T);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [url]);
  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, ...deps]);
  return { data, err };
}

type Gaps = { unclear: UnclearDoc[]; source: "llm" | "rules" | "none"; cached: boolean; recurring: RecurringQuestion[]; circle?: { line: string; people: number; topic: string; gap: RecurringQuestion["gap"] }[] };

export function ContentGaps({ snap, me }: { snap: Snapshot; me: Employee }) {
  const lastAttempt = snap.quiz_attempts[0]?.id;
  const { data, err } = useHrFetch<Gaps>(`/api/insights/content-gaps?actorId=${encodeURIComponent(me.id)}`, [lastAttempt, snap.today, snap.faq.length, snap.circle_screens.length]);
  return (
    <Section title="Content gaps" subtitle="Where documents may be letting joiners down" icon={FileWarning} info="content_gaps">
      {!data ? (
        err ? (
          <p className="text-[14px] font-medium text-bad" role="alert">
            {err}
          </p>
        ) : (
          <Skeleton rows={3} className="h-20" />
        )
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h3 className="text-[19px] leading-[26px] font-semibold">Documents that may be unclear</h3>
              {data.source !== "none" && <span className={`chip ${data.source === "llm" ? "bg-accent-soft" : "bg-surface-2"}`}>{data.source === "llm" ? `AI fix${data.cached ? " · cached" : ""}` : "Rules fix"}</span>}
            </div>
            {data.unclear.length === 0 ? (
              <Empty title="No unclear documents">When many joiners miss the same knowledge-check question, the document shows up here.</Empty>
            ) : (
              <ul className="space-y-3">
                {data.unclear.map((u) => (
                  <li key={u.doc_id} className="panel space-y-2 p-3.5">
                    <div className="font-semibold">{u.title}</div>
                    <ul className="space-y-2">
                      {u.missed.map((m) => (
                        <li key={m.id}>
                          <div className="flex items-baseline justify-between gap-3 text-[14px]">
                            <span className="min-w-0">“{m.q}”</span>
                            <span className="num shrink-0">{m.pct}% missed</span>
                          </div>
                          <Bar pct={m.pct} color="var(--warn)" label={`${m.pct}% missed`} height={8} />
                          <div className="meta mt-0.5">
                            Section: {m.section} · {m.missed} of {m.answers} answers wrong
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p className="rounded-[8px] border-[1.5px] border-line bg-surface px-2.5 py-1.5 text-[14px]">
                      <b>Suggested fix:</b> {u.fix}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-[19px] leading-[26px] font-semibold">
              <Repeat className="h-5 w-5 text-accent-text" aria-hidden /> Recurring anonymous questions
            </h3>
            {data.recurring.length === 0 ? (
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
                        {g.count} asks · {g.unanswered} not answered by the documents
                      </span>
                      {g.gap && <span className="chip mt-1.5 max-w-full whitespace-normal bg-warn-soft normal-case tracking-normal">{g.gap.doc ? `Possible document gap: ${g.gap.doc}` : "No document covers this"}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-6 mb-3 flex items-center gap-2 text-[19px] leading-[26px] font-semibold">
              <Repeat className="h-5 w-5 text-accent-text" aria-hidden /> Asked in Joiner Circle threads
            </h3>
            {!data.circle?.length ? (
              <Empty title="Nothing recurring yet">When two or more joiners ask the same thing in their cohort thread, it shows here — counted, never named.</Empty>
            ) : (
              <ul className="space-y-3">
                {data.circle.map((g) => (
                  <li key={g.line} className="panel flex flex-wrap items-start gap-3 p-3.5">
                    <span className="num grid h-10 min-w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft px-2 text-lg" aria-label={`${g.people} joiners`}>
                      {g.people}
                    </span>
                    <span className="min-w-[12rem] flex-1">
                      <span className="block font-semibold">{g.line}</span>
                      <span className="meta block">Topic: {g.topic}</span>
                      {g.gap && <span className="chip mt-1.5 max-w-full whitespace-normal bg-warn-soft normal-case tracking-normal">{g.gap.doc ? `Possible document gap: ${g.gap.doc}` : "No document covers this"}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}
