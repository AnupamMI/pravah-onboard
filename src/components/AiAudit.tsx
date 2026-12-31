"use client";
// HR › AI Control Room (/hr/ai): the AI core and agents (controlRoom/), then — collapsed — "Every AI call": today's
// tiles, AI usage by feature, recent calls (filterable) and agent run traces.
// Server: GET /api/ai-audit (HR only). What is logged and how: src/lib/server/audit.ts.
import { Activity, ArrowLeft, ListTree, ScrollText, ShieldCheck } from "lucide-react";
import { ControlRoom, ControlRoomSkeleton, tracingText } from "./controlRoom/ControlRoom";
import type { TracingStatus } from "@/lib/langfuseTrace";
import { ScenarioBank, ScenarioBankSkeleton } from "./ScenarioBank";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchJsonEarly } from "@/lib/client/statePrefetch";
import { AUDIT_FEATURE_LABEL, AUDIT_FEATURES, AUDIT_OUTCOMES, AUDIT_ROLES, type AiCallRow, type AuditOutcome, type AuditSummary, type RunTrace } from "@/lib/aiAudit";
import type { UsageSummary } from "@/lib/aiUsage";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import type { Employee, Snapshot } from "@/lib/types";
import { AgentChip } from "./Agents";
import { AppShell } from "./AppShell";
import { AutopilotCard } from "./AutopilotCard";
import { HowAgentsLearn } from "./OutcomeLearning";
import { AiUsageCard, fmt, Mini } from "./controlRoom/AiUsage";
import { Bar, Empty, PageHeader, Section } from "./ui";

type Usage = UsageSummary & { provider: string; available: boolean; reason: string | null; models: { full: string | null; small: string | null } };
type Audit = { usage: Usage; summary: AuditSummary; calls: AiCallRow[]; runs: RunTrace[]; tracing: TracingStatus };

export function AiAuditPage() {
  const { snap } = useData();
  const me = useIdentity(snap, "hr");
  // The loading state is the page itself — same header, same Control Room boxes — so nothing moves when data arrives.
  return (
    <AppShell me={me} loading={<AuditFrame asId={me?.id ?? null}><ControlRoomSkeleton /><ScenarioBankSkeleton /><EveryCallCard data={null} open={false} /></AuditFrame>}>
      {snap && me ? <AuditView snap={snap} me={me} /> : <AuditFrame asId={me?.id ?? null}><ControlRoomSkeleton /><ScenarioBankSkeleton /><EveryCallCard data={null} open={false} /></AuditFrame>}
    </AppShell>
  );
}

function AuditFrame({ asId, children }: { asId: string | null; children: React.ReactNode }) {
  return (
    <div className="space-y-8">
      <Link href={asId ? `/hr?as=${asId}` : "/hr"} className="btn btn-sm w-fit">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Onboarding overview
      </Link>
      <PageHeader eyebrow="HR · AI" title="AI Control Room" highlight="Control Room" subtitle="The AI core and its five agents, live — every number from the agent runs, the approval queue and the AI log. Rules decide the numbers; the AI only words them." />
      {children}
    </div>
  );
}

function useAudit(me: Employee, refreshKey: unknown) {
  const [data, setData] = useState<Audit | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      // The first load usually comes from the request the HTML already started (statePrefetch.ts).
      const r = await fetchJsonEarly(`/api/ai-audit?actorId=${encodeURIComponent(me.id)}`);
      if (!r.ok) throw new Error(String(r.json.error ?? r.status));
      setData(r.json.result as Audit);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [me.id]);
  const first = useRef(true);
  useEffect(() => {
    // First load at once; writes land just after each response, so after a change read again a moment later.
    const id = setTimeout(load, first.current ? 0 : 600);
    first.current = false;
    return () => clearTimeout(id);
  }, [load, refreshKey]);
  return { data, err, reload: load };
}

function AuditView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { data, err, reload } = useAudit(me, snap.stamp ?? snap.events[0]?.id);
  // The Control Room shows at once from the snapshot; only the AI-log numbers wait for /api/ai-audit (in place).
  return (
    <AuditFrame asId={me.id}>
      {err && !data && (
        <p className="card text-[14px] font-medium text-bad" role="alert">
          {err}
        </p>
      )}
      <div id="ai-control-room">
        <ControlRoom snap={snap} me={me} calls={data ? data.calls : null} tracing={data ? data.tracing : null} onTraced={reload} />
      </div>
      <AutopilotCard snap={snap} me={me} />
      <HowAgentsLearn snap={snap} me={me} />
      <ScenarioBank snap={snap} me={me} />
      <EveryCall data={data} snap={snap} me={me} />
    </AuditFrame>
  );
}

/** The full audit, collapsed: today's tiles, usage by feature, every call, and each run's trace. */
function EveryCall({ data, snap, me }: { data: Audit | null; snap: Snapshot; me: Employee }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <EveryCallCard data={data} open={open} onToggle={() => setOpen((o) => !o)} />
      {open && data && (
        <div id="every-ai-call-body" className="space-y-8">
          <TodayTiles data={data} />
          <AiUsageCard snap={snap} me={me} />
          <CallsTable calls={data.calls} />
          <RunTraces runs={data.runs} />
        </div>
      )}
    </>
  );
}

/** The collapsed "Every AI call" card (also its own loading state: same box, "Loading…"). */
function EveryCallCard({ data, open, onToggle }: { data: Audit | null; open: boolean; onToggle?: () => void }) {
  return (
    <>
      <section className="card flex flex-wrap items-center gap-3" id="every-ai-call" aria-label="Every AI call" data-section>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
          <ScrollText className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-[min(100%_-_3.25rem,15rem)] flex-1">
          <h2 className="text-[22px] leading-[28px] font-bold sm:text-[26px] sm:leading-[32px]">Every AI call</h2>
          <p className="meta mt-0.5">
            {data ? <>The full log: {data.calls.length} calls kept</> : "Loading the log…"} · budget, cache, rejects, fallbacks, masked previews and each run&apos;s trace
          </p>
        </div>
        <button type="button" className="btn btn-sm ml-auto" aria-expanded={open} aria-controls="every-ai-call-body" onClick={onToggle} disabled={!data || !onToggle}>
          {open ? "Hide" : "Show"} the log {open ? "▴" : "▾"}
        </button>
      </section>
    </>
  );
}

const ms = (n: number | null) => (n === null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`);

function TodayTiles({ data }: { data: Audit }) {
  const { usage, summary: s } = data;
  const pct = Math.min(100, Math.round((usage.calls / usage.limit) * 100));
  return (
    <Section title="Today" subtitle="Real calendar day (UTC) — calls against the budget, cache, rejects, fallbacks, latency" icon={Activity} info="ai_audit">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {!usage.available ? <span className="chip bg-warn-soft">AI offline · {usage.reason ?? "no key"}</span> : usage.exhausted ? <span className="chip bg-warn-soft">AI offline — daily limit</span> : <span className="chip bg-ok-soft">AI on</span>}
          <span className={`chip ${data.tracing.state === "on" ? "bg-accent-soft" : data.tracing.state === "error" ? "bg-bad-soft" : "bg-neutral-soft"}`} title={data.tracing.state === "off" ? "Tracing is off. Whoever runs the server can turn on Langfuse tracing (setup in the README)." : data.tracing.reason ?? "Each call is also sent to Langfuse as a trace (masked previews and roles only)"}>
            {tracingText(data.tracing)}
          </span>
        </div>
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="font-semibold">Calls today vs budget</span>
            <span className="num">
              {usage.calls} / {usage.limit}
            </span>
          </div>
          <Bar pct={pct} color={usage.exhausted ? "var(--bad)" : "var(--accent)"} label="Calls today vs budget" />
          {s.setupCalls > 0 && <p className="meta mt-1">Includes {s.setupCalls} setup call{s.setupCalls === 1 ? "" : "s"} (scenario:warm) — they share the daily budget but aren&apos;t app traffic.</p>}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Mini label="Cache hit rate" value={`${s.hitRate}%`} sub={`${s.cacheHits} hits · ${s.calls} live calls${s.setupCalls ? ` · ${s.setupCalls} setup` : ""}`} />
          <Mini label="Validation rejects" value={String(s.rejects)} sub="replies the checks refused" />
          <Mini label="Fallbacks" value={String(s.fallbacks)} sub="rules answered instead" />
          <Mini label="Latency p50 / p95" value={`${ms(s.p50)} / ${ms(s.p95)}`} sub="model calls today" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <ReasonList title="Fallbacks by reason" items={s.fallbacksByReason} empty="No fallbacks today." />
          <ReasonList title="Rejects by reason" items={s.rejectsByReason} empty="No rejected replies today." />
        </div>
      </div>
    </Section>
  );
}

function ReasonList({ title, items, empty }: { title: string; items: { reason: string; count: number }[]; empty: string }) {
  return (
    <div className="panel p-3">
      <div className="label mb-2">{title}</div>
      {items.length ? (
        <ul className="space-y-1 text-[14px]">
          {items.map((i) => (
            <li key={i.reason} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">{i.reason}</span>
              <span className="num shrink-0">{i.count}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="meta">{empty}</p>
      )}
    </div>
  );
}

const OUTCOME_CHIP: Record<AuditOutcome, { label: string; cls: string }> = {
  ok: { label: "OK", cls: "bg-ok-soft" },
  validated_reject: { label: "Rejected", cls: "bg-warn-soft" },
  fallback: { label: "Fallback", cls: "bg-warn-soft" },
  error: { label: "Error", cls: "bg-bad-soft" },
};
const ROLE_LABEL: Record<string, string> = { joiner: "Joiner", manager: "Manager", hr: "HR", system: "System" };
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function CallsTable({ calls }: { calls: AiCallRow[] }) {
  const [feature, setFeature] = useState("all");
  const [outcome, setOutcome] = useState("all");
  const [role, setRole] = useState("all");
  const [cache, setCache] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(25);
  const shown = useMemo(
    () =>
      calls.filter(
        (c) =>
          (feature === "all" || c.feature === feature) &&
          (outcome === "all" || c.outcome === outcome) &&
          (role === "all" || c.actor_role === role) &&
          (cache === "all" || (cache === "hits" ? c.cache_hit : !c.cache_hit)),
      ),
    [calls, feature, outcome, role, cache],
  );
  return (
    <Section title="Recent AI calls" subtitle="Newest first — every call, cache hit, rejected reply and fallback; tap a row for the masked previews" icon={ScrollText} info="ai_calls" count={calls.length}>
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Filter label="Feature" value={feature} onChange={setFeature} options={AUDIT_FEATURES.map((f) => [f, AUDIT_FEATURE_LABEL[f]])} />
        <Filter label="Outcome" value={outcome} onChange={setOutcome} options={AUDIT_OUTCOMES.map((o) => [o, OUTCOME_CHIP[o].label])} />
        <Filter label="Role" value={role} onChange={setRole} options={AUDIT_ROLES.map((r) => [r, ROLE_LABEL[r]])} />
        <Filter
          label="Cache"
          value={cache}
          onChange={setCache}
          options={[
            ["hits", "Cache hits"],
            ["calls", "Model calls"],
          ]}
        />
      </div>
      {!shown.length ? (
        <Empty title={calls.length ? "No calls match these filters" : "No AI calls yet"}>{calls.length ? "Clear a filter to see more." : "Ask the assistant, open a document summary or run the agents — each call appears here."}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[14px]">
            <thead>
              <tr className="label">
                <th className="py-1.5 pr-3 font-semibold">Time</th>
                <th className="py-1.5 pr-3 font-semibold">Feature</th>
                <th className="py-1.5 pr-3 font-semibold">Outcome</th>
                <th className="py-1.5 pr-3 font-semibold">Model</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Latency</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Tokens in / out</th>
                <th className="py-1.5 font-semibold">Role</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((c) => (
                <CallRow key={c.id} c={c} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > limit && (
        <button type="button" className="btn btn-sm mt-3" onClick={() => setLimit(limit + 50)}>
          Show more ({shown.length - limit} left)
        </button>
      )}
    </Section>
  );
}

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="label">{label}</span>
      <select className="select w-full min-w-0" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">All</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function CallRow({ c, open, onToggle }: { c: AiCallRow; open: boolean; onToggle: () => void }) {
  const o = OUTCOME_CHIP[c.outcome];
  return (
    <>
      <tr className="cursor-pointer border-t-[1.5px] border-line align-top hover:bg-raised" onClick={onToggle} aria-expanded={open}>
        <td className="num py-1.5 pr-3 whitespace-nowrap">
          <button type="button" className="text-left underline-offset-2 hover:underline" aria-expanded={open} onClick={(e) => (e.stopPropagation(), onToggle())}>
            {time(c.at)}
          </button>
        </td>
        <td className="py-1.5 pr-3">
          {AUDIT_FEATURE_LABEL[c.feature]}
          {c.run_id && <div className="meta num">{c.run_id}</div>}
        </td>
        <td className="py-1.5 pr-3">
          <span className="flex flex-wrap gap-1">
            <span className={`chip ${o.cls}`}>{o.label}</span>
            {c.cache_hit && <span className="chip bg-accent-soft">Cache</span>}
          </span>
        </td>
        <td className="py-1.5 pr-3 break-all">{c.model ?? "—"}</td>
        <td className="num py-1.5 pr-3 text-right whitespace-nowrap">{c.cache_hit ? "—" : ms(c.latency_ms)}</td>
        <td className="num py-1.5 pr-3 text-right whitespace-nowrap">{c.tokens_in || c.tokens_out ? `${fmt(c.tokens_in)} / ${fmt(c.tokens_out)}` : "—"}</td>
        <td className="py-1.5">{ROLE_LABEL[c.actor_role]}</td>
      </tr>
      {open && (
        <tr className="bg-raised">
          <td colSpan={7} className="px-3 py-3">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[14px] md:grid-cols-[10rem_1fr]">
              <dt className="label">Prompt version</dt>
              <dd className="num">{c.prompt_version}</dd>
              {c.reject_reason && (
                <>
                  <dt className="label">Rejected because</dt>
                  <dd>{c.reject_reason}</dd>
                </>
              )}
              {c.fallback_reason && (
                <>
                  <dt className="label">Fallback</dt>
                  <dd>{c.fallback_reason}</dd>
                </>
              )}
              <dt className="label">Input (masked)</dt>
              <dd className="break-words">{c.input_preview ?? "—"}</dd>
              <dt className="label">Output (masked)</dt>
              <dd className="break-words">{c.output_preview ?? "—"}</dd>
            </dl>
          </td>
        </tr>
      )}
    </>
  );
}

function RunTraces({ runs }: { runs: RunTrace[] }) {
  const [pick, setPick] = useState<string | null>(null);
  const run = runs.find((r) => r.run_id === pick) ?? runs[0] ?? null;
  return (
    <Section title="Agent run trace" subtitle="One run, step by step — each agent's board lines and the LLM calls between them, in order" icon={ListTree} info="agent_trace">
      {!run ? (
        <Empty title="No agent runs yet">Press “Run agents now” on the onboarding overview.</Empty>
      ) : (
        <div className="space-y-4">
          <label className="flex max-w-md flex-col gap-1">
            <span className="label">Run</span>
            <select className="select w-full" value={run.run_id} onChange={(e) => setPick(e.target.value)}>
              {runs.map((r) => (
                <option key={r.run_id} value={r.run_id}>
                  {new Date(r.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })} · {r.run_id}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2 text-[14px]">
            {run.outcome && <span className={`chip ${OUTCOME_CHIP[run.outcome].cls}`}>{OUTCOME_CHIP[run.outcome].label}</span>}
            <span className="chip bg-raised normal-case tracking-normal">{ms(run.duration_ms)}</span>
            <span className="chip bg-raised normal-case tracking-normal">
              {run.llm_calls} LLM call{run.llm_calls === 1 ? "" : "s"} · {fmt(run.tokens)} tokens
            </span>
            {run.summary && <span className="meta">{run.summary}</span>}
          </div>
          {!run.steps.length ? (
            <p className="meta">This run’s board lines are no longer kept (only the latest runs are).</p>
          ) : (
            <ol className="space-y-2">
              {run.steps.map((s, i) => (
                <li key={i} className="grid grid-cols-[4rem_1fr] items-start gap-3 border-t-[1.5px] border-line pt-2 first:border-t-0 first:pt-0">
                  <span className="num meta pt-0.5 text-right">+{((new Date(s.at).getTime() - new Date(run.steps[0].at).getTime()) / 1000).toFixed(1)} s</span>
                  {s.kind === "line" ? (
                    <div className="flex min-w-0 flex-wrap items-start gap-2">
                      <AgentChip agent={s.agent} short />
                      <span className="min-w-0 flex-1 text-[14px]">{s.text || s.type.replace(/_/g, " ")}</span>
                    </div>
                  ) : (
                    <div className="panel flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 text-[14px]">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-accent-text" aria-hidden />
                      <b className="font-semibold">LLM · {AUDIT_FEATURE_LABEL[s.feature]}</b>
                      <span className={`chip ${OUTCOME_CHIP[s.outcome].cls}`}>{OUTCOME_CHIP[s.outcome].label}</span>
                      <span className="num meta">
                        {ms(s.latency_ms)} · {fmt(s.tokens_in)} / {fmt(s.tokens_out)} tokens · {s.model ?? "—"} · {s.prompt_version}
                      </span>
                      {s.reason && <span className="meta w-full">{s.reason}</span>}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Section>
  );
}
