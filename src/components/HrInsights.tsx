"use client";
// HR: "Content gaps" (documents that may be unclear + recurring anonymous questions) and "AI usage".
import { plainOfflineReason } from "@/lib/offlineReason";
import { Cpu, FileWarning, Repeat } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { RecurringQuestion } from "@/lib/anon";
import type { ModelHeadroom } from "@/lib/modelChain";
import type { UsageSummary } from "@/lib/aiUsage";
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
    <Section title="Content gaps" subtitle="Where the documents may be letting joiners down — from knowledge checks, anonymous questions and Joiner Circle threads" icon={FileWarning} info="content_gaps">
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

type Usage = UsageSummary & {
  provider: string;
  available: boolean;
  reason: string | null;
  models: { full: string | null; small: string | null };
  headroom?: ModelHeadroom[];
  setupModel?: string;
  lastAnswer?: { model: string; at: string; feature: string; note: string | null } | null;
};

export function AiUsageCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const lastEvent = snap.events[0]?.id;
  const { data, err } = useHrFetch<Usage>(`/api/ai-usage?actorId=${encodeURIComponent(me.id)}`, [lastEvent]);
  return (
    <Section title="AI usage" subtitle="Calls today against the daily budget — rules and the cache do most of the work" icon={Cpu} info="ai_usage">
      {!data ? (
        err ? (
          <p className="text-[14px] font-medium text-bad" role="alert">
            {err}
          </p>
        ) : (
          <Skeleton rows={3} className="h-10" />
        )
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {!data.available ? <span className="chip bg-warn-soft">AI offline · {plainOfflineReason(data.reason)}</span> : data.exhausted ? <span className="chip bg-warn-soft">AI offline — daily limit</span> : <span className="chip bg-ok-soft">AI on</span>}
            <span className="meta">
              {data.provider} · Ask Pravah starts at {data.models.full ?? "—"} · drafts &amp; summaries at {data.models.small ?? "—"}
            </span>
          </div>
          {data.headroom && data.headroom.length > 0 && <ModelHeadroomTable rows={data.headroom} last={data.lastAnswer ?? null} />}
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="font-semibold">Calls today</span>
              <span className="num">
                {data.calls} / {data.limit}
              </span>
            </div>
            <Bar pct={Math.min(100, Math.round((data.calls / data.limit) * 100))} color={data.exhausted ? "var(--bad)" : "var(--accent)"} label="Calls today" />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Mini label="Cache hit rate" value={`${data.hitRate}%`} sub={`${data.cacheHits} hits`} />
            <Mini label="Tokens in" value={fmt(data.tokensIn)} />
            <Mini label="Tokens out" value={fmt(data.tokensOut)} />
            <Mini label="Fallbacks" value={String(data.fallbacks)} sub="rules answered" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-[14px]">
              <thead>
                <tr className="label">
                  <th className="py-1.5 pr-3 font-semibold">Feature</th>
                  <th className="py-1.5 pr-3 text-right font-semibold">Calls</th>
                  <th className="py-1.5 pr-3 text-right font-semibold">Cache hits</th>
                  <th className="py-1.5 pr-3 text-right font-semibold">Tokens</th>
                  <th className="py-1.5 text-right font-semibold">Fallbacks</th>
                </tr>
              </thead>
              <tbody>
                {data.byFeature.map((f) => (
                  <tr key={f.feature} className="border-t-[1.5px] border-line">
                    <td className="py-1.5 pr-3">{f.label}</td>
                    <td className="num py-1.5 pr-3 text-right">{f.calls}</td>
                    <td className="num py-1.5 pr-3 text-right">{f.cacheHits}</td>
                    <td className="num py-1.5 pr-3 text-right">{fmt(f.tokensIn + f.tokensOut)}</td>
                    <td className="num py-1.5 text-right">{f.fallbacks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="meta">Real calendar day (UTC), not the simulated date. Limits: 20 assistant questions per person, 3 anonymous questions per browser.</p>
        </div>
      )}
    </Section>
  );
}

export const fmt = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function Mini({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="panel p-3">
      <div className="num text-[22px] leading-none">{value}</div>
      <div className="meta mt-1">{label}</div>
      {sub && <div className="meta">{sub}</div>}
    </div>
  );
}

/** Each model's headroom today: requests and tokens used vs the free-tier limits, and whether the chain can use it. */
function ModelHeadroomTable({ rows, last }: { rows: ModelHeadroom[]; last: { model: string; at: string; feature: string; note: string | null } | null }) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[14px]">
          <caption className="label mb-1 text-left">Models today · free tier: 100 requests and 200K tokens a day, 10 a minute, 8K tokens a minute each</caption>
          <thead>
            <tr className="label">
              <th scope="col" className="py-1.5 pr-3 font-semibold">Model</th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">Used for</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Requests</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Tokens</th>
              <th scope="col" className="py-1.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.model} className="border-t-[1.5px] border-line">
                <td className="py-1.5 pr-3 font-medium">{m.label}</td>
                <td className="meta py-1.5 pr-3">{m.role}</td>
                <td className="num py-1.5 pr-3 text-right">
                  {m.requests + m.setupRequests} / {m.requestLimit}
                  {m.setupRequests > 0 && <span className="meta block">{m.setupRequests} by setup</span>}
                  {m.providerRemainingRequests !== null && <span className="meta block">provider says {m.providerRemainingRequests} left</span>}
                </td>
                <td className="num py-1.5 pr-3 text-right">
                  {fmt(m.tokens)} / {fmt(m.tokenLimit)}
                </td>
                <td className="py-1.5">
                  <span className={`chip ${m.ok ? "bg-ok-soft" : "bg-warn-soft"}`}>{m.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">
        {last ? (
          <>
            Last answer by <span className="font-semibold text-ink">{last.model}</span> · {last.at.slice(11, 16)} UTC{last.note ? ` · ${last.note}` : ""}
          </>
        ) : (
          "No model has answered yet today."
        )}
      </p>
    </div>
  );
}
