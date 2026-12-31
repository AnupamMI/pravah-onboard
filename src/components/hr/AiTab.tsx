"use client";
// HR · AI tab: the AI core, agent findings, the approval queue, the AI summary, the Control Room link and activity.
import { ArrowRight, Cpu, History, Sparkles } from "lucide-react";
import Link from "next/link";
import { latestInsight } from "@/lib/agents/view";
import { whoNeedsAttention } from "@/lib/attention";
import { healthOverview } from "@/lib/overview";
import type { Snapshot } from "@/lib/types";
import type { JoinerSummary } from "@/lib/views";
import { AgentBoard, AgentChip, ApprovalQueue } from "../Agents";
import { AiCoreCard } from "../AiCoreCard";
import { WhatWorkedPanel } from "../PastCohort";
import { ActivityPanel } from "../shared";
import { Tip, TipBody } from "../Tip";
import { Empty, HealthBadge, Section } from "../ui";
import type { HrTabProps } from "./types";

export default function AiTab({ snap, me, all }: HrTabProps) {
  return (
    <>
      {/* The AI team's intro card shows with "What your AI team found" (one section at a time). */}
      <div data-with="agents">
        <AiCoreCard snap={snap} me={me} />
      </div>
      {/* The AI card, then the queue full width below it (no empty column next to a long queue). */}
      <div className="space-y-6 lg:space-y-8">
        <AgentBoard snap={snap} me={me} />
        <ApprovalQueue snap={snap} me={me} />
      </div>
      <Section title="AI summary & interventions" subtitle="A short read-out and the top three next steps" icon={Sparkles} info="ai_summary" action={<SummaryLabel snap={snap} />}>
        <Summary all={all} snap={snap} />
      </Section>
      <Section title="AI Control Room" subtitle="What each AI agent did, and every AI call" icon={Cpu}>
        <p className="mb-4 text-fg-2">See what each agent did last, when the AI helped, the safety rules, and every AI call.</p>
        <Link href={`/hr/ai?as=${me.id}`} className="btn-primary w-fit">
          Open the AI Control Room <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </Section>
      <Section title="What worked for past joiners" subtitle="Onboarding habits that went with good outcomes, computed in code" icon={History}>
        <WhatWorkedPanel snap={snap} me={me} />
      </Section>
      <ActivityPanel snap={snap} me={me} limit={4} />
    </>
  );
}

function Summary({ all, snap }: { all: JoinerSummary[]; snap: Snapshot }) {
  const attention = whoNeedsAttention(all);
  const overdue = all.flatMap((j) => j.overdue);
  const compliance = overdue.filter((t) => t.tags.includes("compliance") || t.mandatory);
  const byDept = Object.entries(
    overdue.reduce<Record<string, number>>((m, t) => {
      const d = all.find((j) => j.joiner.id === t.employee_id)!.joiner.department;
      m[d] = (m[d] ?? 0) + 1;
      return m;
    }, {}),
  ).sort((a, b) => b[1] - a[1]);
  const ownerCounts = overdue.reduce<Record<string, number>>((m, t) => ((m[t.owner_role] = (m[t.owner_role] ?? 0) + 1), m), {});
  const topOwner = Object.entries(ownerCounts).sort((a, b) => b[1] - a[1])[0];
  const overview = healthOverview(all);

  const report = latestInsight(snap);
  const ai = report?.source === "llm";
  const themes = (report?.themes ?? []).filter((t) => t.id !== "positive").slice(0, 3);

  return (
    <div className="space-y-6">
      {ai && (
        <div className="rounded-[10px] border-2 border-edge p-4" style={{ background: "var(--agent-insight-soft)" }}>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <AgentChip agent="insight" />
            <span className="meta">Written by AI from the themes below · facts and quotes come from real feedback</span>
          </div>
          <p className="leading-relaxed">{report.summary}</p>
        </div>
      )}
      <p className="leading-relaxed text-fg-2">
        {overview.text}{" "}
        {overdue.length} tasks are overdue{byDept[0] && <>, {Math.round((byDept[0][1] / overdue.length) * 100)}% of them in {byDept[0][0]}</>}
        {compliance.length > 0 && <>; {compliance.length} are mandatory or compliance items</>}.
        {topOwner && <> Most overdue work sits with the <b className="font-semibold text-fg">{topOwner[0] === "joiner" ? "joiners themselves" : topOwner[0]}</b> ({topOwner[1]}).</>}
        {snap.feedback.some((f) => f.rating !== null && f.rating <= 2) && <> At least one survey reports a confusing first week.</>}
      </p>
      {themes.length > 0 && (
        <div>
          <div className="label mb-3">Themes, with evidence</div>
          <ul className="space-y-3">
            {themes.map((t) => (
              <li key={t.id} className="panel p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-semibold">{t.title}</b>
                  <span className="chip bg-neutral-soft">{t.mentions} mention{t.mentions > 1 ? "s" : ""}</span>
                </div>
                {t.evidence.slice(0, 2).map((e) => (
                  <p key={e.quote} className="mt-1.5 text-[14px] text-fg-2">
                    “{e.quote}” <span className="meta whitespace-nowrap">— {e.joiner}, {e.source}{e.rating ? ` · ${e.rating}/5` : ""}</span>
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ai && report.interventions.length > 0 ? (
        <div>
          <div className="label mb-3">Recommended interventions · Analyst agent</div>
          <ol className="space-y-3">
            {report.interventions.map((x, i) => (
              <li key={x} className="flex gap-3">
                <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-[14px]">{i + 1}</span>
                <p className="min-w-0 pt-0.5">{x}</p>
              </li>
            ))}
          </ol>
          <p className="meta mt-5">Suggestions only — reminders and plan changes go through the approval queue.</p>
        </div>
      ) : (
      <div>
        <div className="label mb-3">Recommended interventions</div>
        {attention.length === 0 ? (
          <Empty title="No interventions needed">Every joiner is on track and no big warning signal is open.</Empty>
        ) : (
          <ol className="space-y-4">
            {attention.slice(0, 3).map((a, i) => (
              <li key={a.joiner.id} className="flex gap-3">
                <span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-[14px]">{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-semibold">{a.joiner.name}</b>
                    <HealthBadge health={a.health} name={a.joiner.name} />
                  </div>
                  <p className="mt-0.5 text-fg-2">{a.actions[0]}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="meta mt-5">Proposals only — nothing is sent. Act on them from the approval queue.</p>
      </div>
      )}
    </div>
  );
}

function SummaryLabel({ snap }: { snap: Snapshot }) {
  const report = latestInsight(snap);
  if (report?.source === "llm") {
    return (
      <Tip content={<TipBody title="Analyst agent" lines={["Themes and quotes are picked by rules from real feedback.", "The AI worded the summary and next steps (once per run, only when feedback changed)."]} />}>
        <button type="button" className="chip" style={{ background: "var(--agent-insight-soft)" }}>Analyst agent</button>
      </Tip>
    );
  }
  return (
    <Tip content={<TipBody title="Standard draft" lines={["Put together from your data with standard wording. When the AI is on, the Analyst agent words it after the next run."]} />}>
      <button type="button" className="chip bg-neutral-soft">Standard draft</button>
    </Tip>
  );
}
