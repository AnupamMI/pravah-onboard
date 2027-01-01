"use client";
// Outcome learning in the views: the AI Control Room panel "How the agents learn" (each decision point, its
// strategies, +/− counts, success rate, sample size, the current favourite, early signals and exploring), and the one
// line on each proposal ("Chose <strategy>: worked X% across N past cases."). Numbers from src/lib/learning.ts.
import { Brain } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import type { Employee, Snapshot } from "@/lib/types";
import { Empty, Section, Skeleton } from "./ui";

type Arm = { arm: string; label: string; plus: number; minus: number; n: number; rate: number; live: number; early: boolean };
type Decision = { id: string; label: string; arms: Arm[]; favourite: string; favouriteLabel: string; early: boolean; default: string; explore: boolean; chosen: number; exploring: number };
type Panel = { label: string; minCases: number; earlyLabel: string; noExperiment: string; countsNote: string; banditNote: string; decisions: Decision[]; byNudge: Record<string, string[]>; recent: { decision: string; arm: string; reward: number; reason: string; on: string }[]; liveUpdates: number };

// One request per viewer and data version, shared by every proposal row on the page.
const cache = new Map<string, Promise<Panel | null>>();
function usePanel(viewerId: string, stamp: string): Panel | null {
  const { post } = useData();
  const key = `${viewerId}|${stamp}`;
  const [state, setState] = useState<{ key: string; panel: Panel | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (!cache.has(key)) cache.set(key, post<Panel>("/api/outcome-learning", { actorId: viewerId }, { read: true }).catch(() => null));
    void cache.get(key)!.then((panel) => live && setState({ key, panel }));
    return () => {
      live = false;
    };
  }, [post, viewerId, key]);
  return state?.key === key ? state.panel : null;
}

/** The line on a proposal (HR and managers). */
export function StrategyLine({ nudgeId, snap, me }: { nudgeId: string; snap: Snapshot; me: Employee }) {
  const panel = usePanel(me.id, `${snap.stamp ?? ""}`);
  const lines = panel?.byNudge[nudgeId];
  if (!lines?.length) return null;
  return (
    <p className="flex items-start gap-1.5 text-[14px] leading-5 text-fg-2" data-strategy-line>
      <Brain className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden />
      <span>{lines.join(" ")}</span>
    </p>
  );
}

/** HR · AI Control Room: How the agents learn. */
export function HowAgentsLearn({ snap, me }: { snap: Snapshot; me: Employee }) {
  const panel = usePanel(me.id, `${snap.stamp ?? ""}`);
  return (
    <Section title="How the agents learn" subtitle="Scored by results; only low-stakes choices explore, at-risk joiners get the best" icon={Brain}>
      {!panel ? (
        <Skeleton rows={4} />
      ) : !panel.decisions.length ? (
        <Empty title="Nothing to show yet" />
      ) : (
        <>
          <p className="mb-2 font-semibold" data-synthetic-note>
            History is synthetic demo data (fixed seed); real outcomes update it live.
          </p>
          <p className="mb-2 text-[14px]" data-bandit-note>
            {panel.banditNote}
          </p>
          <p className="mb-3 text-[14px] text-fg-2">
            +1 when it worked (done within 3 working days, the next pulse went up, the meeting happened); −1 when it didn&apos;t (ignored past 3 working days, the pulse dropped, or a person said no because it was the wrong recommendation). Starting history: <span className="chip bg-neutral-soft">{panel.label}</span> · {panel.liveUpdates} live update{panel.liveUpdates === 1 ? "" : "s"} since the reset.
          </p>
          <p className="mb-3 text-[14px]" data-counts-note>
            <b>{panel.countsNote}.</b> When someone says no, they pick a reason in one click: only “Wrong recommendation” is −1. “Person unavailable”, “Policy / timing” and “Already handled” are recorded but change no score; “Other” (the default) and an undo count as neutral.
          </p>
          <p className="mb-3 rounded-[10px] border-2 border-edge bg-accent-soft px-3 py-2 text-[14px]" data-no-experiment>
            <b>{panel.noExperiment}.</b> Random exploration is only for low-stakes choices: a reminder&apos;s send time and tone, and the welcome email&apos;s style. For a joiner at risk the agents always use the best strategy so far, and show the others with their success rates so a person can choose another.
          </p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-learning-panel>
            {panel.decisions.map((d) => (
              <div key={d.id} className="rounded-[12px] border-2 border-edge bg-raised p-3" data-decision={d.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-semibold">{d.label}</h4>
                  {d.early ? <span className="chip bg-warn-soft">{panel.earlyLabel}: using the default</span> : <span className="chip bg-ok-soft">Favourite: {d.favouriteLabel}</span>}
                  {!d.explore && <span className="chip bg-accent-soft">Never explores: always the best</span>}
                </div>
                <table className="mt-2 w-full text-[14px]">
                  <thead>
                    <tr className="text-left text-fg-2">
                      <th className="py-1 font-medium">Strategy</th>
                      <th className="py-1 text-right font-medium">+ / −</th>
                      <th className="py-1 text-right font-medium">Success</th>
                      <th className="py-1 text-right font-medium">Cases</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.arms.map((a) => (
                      <tr key={a.arm} className="border-t border-line">
                        <td className="py-1">
                          {a.label}
                          {a.arm === d.favourite && !d.early && <b className="ml-1 text-accent-text">★</b>}
                          {a.early && <span className="chip ml-1 bg-warn-soft">{panel.earlyLabel}</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {a.plus} / {a.minus}
                        </td>
                        <td className="py-1 text-right tabular-nums">{a.rate}%</td>
                        <td className="py-1 text-right tabular-nums">
                          {a.n}
                          {a.live ? <span className="meta"> ({a.live} live)</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="meta mt-2">
                  {d.chosen ? `Chosen for ${d.chosen} open proposal${d.chosen === 1 ? "" : "s"}` : "Not used by an open proposal yet"}
                  {!d.explore
                    ? " · no random exploration: the best strategy so far, with the others shown on each proposal for a person to choose"
                    : d.exploring
                      ? ` · exploring: ${d.exploring} tried a non-favourite strategy to keep learning`
                      : d.chosen
                        ? " · exploring: none this time — the favourite drew highest"
                        : ""}
                </p>
              </div>
            ))}
          </div>
          {panel.recent.length > 0 && (
            <div className="mt-4">
              <h4 className="font-semibold">Latest results</h4>
              <ul className="mt-1 space-y-1 text-[14px]">
                {panel.recent.map((r, i) => (
                  <li key={i}>
                    <span className={`chip ${r.reward > 0 ? "bg-ok-soft" : r.reward < 0 ? "bg-bad-soft" : "bg-neutral-soft"}`}>{r.reward > 0 ? "+1" : r.reward < 0 ? "−1" : "0"}</span> {r.arm}: {r.reason} <span className="meta">· {r.on}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="meta mt-3">Early signal (small sample): fewer than {panel.minCases} cases for a strategy — shown, but the agents use the default until there&apos;s more evidence.</p>
        </>
      )}
    </Section>
  );
}
