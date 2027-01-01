// Outcome learning (reinforcement-learning style). Pure and tested: the decision points and their strategies ("arms"),
// the reward rules (results, not just completion), the stats (history from the fictional earlier cohort + live reward
// events), and the policy — Beta-Bernoulli Thompson sampling with a fixed seed, so the demo and tests are stable.
//
// Thompson sampling in plain words: each strategy keeps a count of wins (+1) and losses (−1). To choose, draw one
// random number per strategy from Beta(1 + wins, 1 + losses) — a guess at its success rate that is spread out when
// there's little evidence and tight when there's a lot — and use the strategy with the highest draw. Strong
// favourites win almost every time; uncertain ones still get tried now and then ("exploring").
// Small-sample guard: if any strategy at a decision point has fewer than MIN_CASES cases, the numbers are shown as
// an "Early signal (small sample)" but the agents use the default (today's rules choice).
// Stakes guard: random exploration only where a less good pick costs little (a reminder's send time or tone, the
// welcome email's style). For a joiner at risk, never: the agents use the best strategy so far and show the others
// with their success rates, so a person can choose another.
import { PAST_CASES } from "@/data/pastStrategies";
import { addDays } from "./dates";
import type { RejectReason } from "./rejectReasons";

const LEARN_SEED = 20261231;
export const MIN_CASES = 10;
const REWARD_DAYS = 3; // working days
export const EARLY_SIGNAL = "Early signal (small sample)";

export type DecisionId = "at_risk" | "reminder_time" | "reminder_tone" | "welcome_email";
export const DECISIONS: Record<DecisionId, { label: string; arms: string[]; default: string }> = {
  at_risk: { label: "At-risk joiner intervention", arms: ["buddy_checkin", "manager_1on1", "refresher_shadowing"], default: "buddy_checkin" },
  reminder_time: { label: "Reminder send time", arms: ["morning", "afternoon"], default: "morning" },
  reminder_tone: { label: "Reminder tone", arms: ["friendly", "firm"], default: "friendly" },
  welcome_email: { label: "Welcome email", arms: ["short", "detailed"], default: "detailed" },
};
export const DECISION_ORDER = Object.keys(DECISIONS) as DecisionId[];
/** Which decisions may explore at random (Thompson sampling). Only the low-stakes ones. */
export const EXPLORE: Record<DecisionId, boolean> = { at_risk: false, reminder_time: true, reminder_tone: true, welcome_email: true };
export const NO_EXPERIMENT = "We don't experiment on joiners who need help";
export const ARM_LABEL: Record<string, string> = {
  buddy_checkin: "buddy check-in",
  manager_1on1: "manager 1:1",
  refresher_shadowing: "refresher / mentor shadowing",
  morning: "morning send (09:30)",
  afternoon: "afternoon send (14:30)",
  friendly: "friendly tone",
  firm: "firm tone",
  short: "short welcome email",
  detailed: "detailed welcome email",
};
/** The firm tone adds one line to a reminder (the friendly tone is today's wording, unchanged). */
export const FIRM_LINE = " This is now holding up the plan, so please treat it as a priority.";

// ------------------------------------------------------------------ rewards (results, not just completion)
export { COUNTS_NOTE, REJECT_REASON_IDS, REJECT_REASONS, type RejectReason } from "./rejectReasons";

export type RewardRule =
  | "done_in_time" | "done_late" | "ignored" | "pulse_up" | "pulse_down" | "meeting_happened"
  | "rejected" // a person rewrote a welcome-email draft (pre-joining pack)
  | "rejected_wrong" | "rejected_unavailable" | "rejected_policy" | "rejected_handled" | "rejected_other"
  | "undone" | "undone_wrong";
/** +1 worked, −1 didn't, 0 recorded but not counted (the reason says it wasn't the strategy's fault). */
export const REWARD: Record<RewardRule, 1 | 0 | -1> = {
  done_in_time: 1, pulse_up: 1, meeting_happened: 1, done_late: -1, ignored: -1, pulse_down: -1, rejected: -1,
  rejected_wrong: -1, rejected_unavailable: 0, rejected_policy: 0, rejected_handled: 0, rejected_other: 0,
  undone: 0, undone_wrong: -1,
};
export const REWARD_TEXT: Record<RewardRule, string> = {
  done_in_time: "done within 3 working days",
  done_late: "done only after 3 working days",
  ignored: "ignored past 3 working days",
  pulse_up: "the next pulse went up",
  pulse_down: "the next pulse went down",
  meeting_happened: "the meeting happened",
  rejected: "a person rewrote the draft",
  rejected_wrong: "a person said no: wrong recommendation",
  rejected_unavailable: "a person said no: person unavailable (not counted)",
  rejected_policy: "a person said no: policy / timing (not counted)",
  rejected_handled: "a person said no: already handled (not counted)",
  rejected_other: "a person said no: other reason (neutral)",
  undone: "a person undid it (neutral)",
  undone_wrong: "a person undid it: wrong recommendation",
};
const REJECT_RULE: Record<RejectReason, RewardRule> = { wrong_recommendation: "rejected_wrong", person_unavailable: "rejected_unavailable", policy_timing: "rejected_policy", already_handled: "rejected_handled", other: "rejected_other" };

/** Weekdays after `from` up to and including `to` (Sat/Sun don't count). */
export function workingDaysBetween(from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}
/** A task done after the proposal: +1 within 3 working days, −1 later. */
export const taskReward = (proposedOn: string, doneOn: string): RewardRule => (workingDaysBetween(proposedOn, doneOn) <= REWARD_DAYS ? "done_in_time" : "done_late");
/** Still open: 0 (pending) until 3 working days have passed, then −1. */
export const pendingReward = (proposedOn: string, today: string): RewardRule | null => (workingDaysBetween(proposedOn, today) > REWARD_DAYS ? "ignored" : null);
/** The next pulse vs the one before: up +1, down −1, the same 0 (no event). */
export const pulseReward = (before: number, after: number): RewardRule | null => (after > before ? "pulse_up" : after < before ? "pulse_down" : null);
/** A person's decision on the proposal, by their reason: only "Wrong recommendation" is −1 (a rejection or an undo);
 *  other reasons are recorded at 0; an approval waits for the result. */
export const decisionReward = (d: "approved" | "rejected" | "undone", reason: RejectReason = "other"): RewardRule | null =>
  d === "rejected" ? REJECT_RULE[reason] : d === "undone" ? (reason === "wrong_recommendation" ? "undone_wrong" : "undone") : null;

/** `n` working days after `from` (Sat/Sun skipped): the end of a choice's outcome window. */
function addWorkingDays(from: string, n: number): string {
  let d = from;
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}
/** When a choice made on `on` is scored at the latest: after REWARD_DAYS working days it counts as ignored. */
export const outcomeWindow = (on: string) => addWorkingDays(on, REWARD_DAYS);

// ------------------------------------------------------------------ stats
export interface Case {
  decision: DecisionId;
  arm: string;
  reward: number;
  source: "history" | "live";
}
export const historyCases = (): Case[] => PAST_CASES.map((c) => ({ decision: c.decision, arm: c.arm, reward: c.reward, source: "history" }));

interface ArmStats {
  arm: string;
  plus: number;
  minus: number;
  n: number;
  /** % successes, rounded. */
  rate: number;
  live: number;
  early: boolean;
}
export interface DecisionStats {
  id: DecisionId;
  label: string;
  arms: ArmStats[];
  /** The arm with the best success rate (ties → the default). */
  favourite: string;
  /** Any arm with fewer than MIN_CASES cases: shown, never acted on. */
  early: boolean;
  default: string;
}

export function learningStats(cases: Case[]): Record<DecisionId, DecisionStats> {
  const out = {} as Record<DecisionId, DecisionStats>;
  for (const id of DECISION_ORDER) {
    const d = DECISIONS[id];
    const arms = d.arms.map((arm) => {
      const mine = cases.filter((c) => c.decision === id && c.arm === arm && c.reward !== 0);
      const plus = mine.filter((c) => c.reward > 0).length;
      const minus = mine.length - plus;
      return { arm, plus, minus, n: mine.length, rate: mine.length ? Math.round((plus / mine.length) * 100) : 0, live: mine.filter((c) => c.source === "live").length, early: mine.length < MIN_CASES };
    });
    const best = [...arms].sort((a, b) => (b.n ? b.plus / b.n : 0) - (a.n ? a.plus / a.n : 0) || Number(b.arm === d.default) - Number(a.arm === d.default))[0];
    out[id] = { id, label: d.label, arms, favourite: best.arm, early: arms.some((a) => a.early), default: d.default };
  }
  return out;
}

// ------------------------------------------------------------------ Thompson sampling (fixed seed)
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function seededRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** One draw from Beta(a, b) for whole a, b ≥ 1: the a-th smallest of a + b − 1 uniform draws (exact). */
export function betaSample(a: number, b: number, r: () => number): number {
  const u = Array.from({ length: a + b - 1 }, () => r()).sort((x, y) => x - y);
  return u[a - 1];
}

export interface Choice {
  decision: DecisionId;
  arm: string;
  /** "thompson" = sampled; "default" = an early signal, so today's rules choice; "best" = a decision that never
   *  explores (EXPLORE), so the best strategy so far. */
  how: "thompson" | "default" | "best";
  exploring: boolean;
  /** The arm's success rate and cases (history + live) at the time of choosing. */
  rate: number;
  n: number;
  why: string;
  draws: Record<string, number>;
  /** For "best": the other strategies, best first, so a person can choose one instead. */
  alternatives?: Alternative[];
  /** The chance this strategy had of being chosen (Thompson sampling), and every strategy's chance: logged so the
   *  policy can be evaluated offline later (inverse propensity scoring). 1 when nothing was left to chance. */
  propensity: number;
  options: { arm: string; p: number }[];
}
export type Alternative = { arm: string; rate: number; n: number };

/** The strategies other than `arm`, best success rate first. */
export const alternativesOf = (s: DecisionStats, arm: string): Alternative[] =>
  s.arms.filter((a) => a.arm !== arm).sort((a, b) => b.rate - a.rate || b.n - a.n).map((a) => ({ arm: a.arm, rate: a.rate, n: a.n }));
const altText = (alts: Alternative[]) => alts.map((a) => `${ARM_LABEL[a.arm]} ${a.rate}% (${a.n} cases)`).join(", ");

/** Thompson sampling's chance of choosing each strategy: P(its Beta(1 + plus, 1 + minus) draw is the highest),
 *  integrated numerically on a fine grid (exact to ~0.001; no randomness, so a run and its log agree). */
export function thompsonProbabilities(arms: { arm: string; plus: number; minus: number }[], steps = 2000): Record<string, number> {
  const xs = Array.from({ length: steps }, (_, i) => (i + 0.5) / steps);
  const curves = arms.map((a) => {
    const logPdf = xs.map((x) => a.plus * Math.log(x) + a.minus * Math.log(1 - x));
    const top = Math.max(...logPdf);
    const pdf = logPdf.map((l) => Math.exp(l - top));
    const sum = pdf.reduce((m, v) => m + v, 0);
    const dens = pdf.map((v) => v / sum);
    let acc = 0;
    const cdf = dens.map((v) => (acc += v) - v / 2);
    return { arm: a.arm, dens, cdf };
  });
  const out: Record<string, number> = {};
  for (const c of curves) {
    let p = 0;
    for (let i = 0; i < steps; i++) p += c.dens[i] * curves.reduce((m, o) => (o === c ? m : m * o.cdf[i]), 1);
    out[c.arm] = p;
  }
  // Six decimals; a sampled strategy always keeps some chance (never exactly 0 or 1), so the log stays usable for
  // inverse propensity scoring.
  const total = Object.values(out).reduce((m, v) => m + v, 0);
  for (const k of Object.keys(out)) out[k] = Math.min(1 - 1e-6, Math.max(1e-6, Math.round((out[k] / total) * 1e6) / 1e6));
  return out;
}
const certain = (s: DecisionStats, arm: string) => s.arms.map((a) => ({ arm: a.arm, p: a.arm === arm ? 1 : 0 }));

/** Choose a strategy for one situation (`key`: e.g. the proposal key). Same stats + key + seed → same choice. */
export function chooseStrategy(decision: DecisionId, key: string, stats: Record<DecisionId, DecisionStats>, seed: number = LEARN_SEED): Choice {
  const s = stats[decision];
  const at = (arm: string) => s.arms.find((a) => a.arm === arm)!;
  if (s.early) {
    const a = at(s.default);
    return { decision, arm: s.default, how: "default", exploring: false, rate: a.rate, n: a.n, draws: {}, propensity: 1, options: certain(s, s.default), why: `${EARLY_SIGNAL}: fewer than ${MIN_CASES} cases for a strategy, so the default (${ARM_LABEL[s.default]}).` };
  }
  if (!EXPLORE[decision]) {
    // No random exploration here: the best strategy so far, and the others for a person to choose from.
    const a = at(s.favourite);
    const alternatives = alternativesOf(s, s.favourite);
    return { decision, arm: s.favourite, how: "best", exploring: false, rate: a.rate, n: a.n, draws: {}, alternatives, propensity: 1, options: certain(s, s.favourite), why: `${NO_EXPERIMENT}: the best strategy so far, ${ARM_LABEL[s.favourite]} (${a.rate}% across ${a.n} cases). Other options: ${altText(alternatives)}.` };
  }
  const r = seededRng(hash(`${seed}|${decision}|${key}`));
  const draws: Record<string, number> = {};
  for (const a of s.arms) draws[a.arm] = Math.round(betaSample(1 + a.plus, 1 + a.minus, r) * 1000) / 1000;
  const arm = s.arms.map((a) => a.arm).sort((x, y) => draws[y] - draws[x])[0];
  const a = at(arm);
  const exploring = arm !== s.favourite;
  const probs = thompsonProbabilities(s.arms);
  return {
    decision,
    arm,
    how: "thompson",
    exploring,
    rate: a.rate,
    n: a.n,
    draws,
    propensity: probs[arm],
    options: s.arms.map((x) => ({ arm: x.arm, p: probs[x.arm] })),
    why: `Thompson sampling: ${s.arms.map((x) => `${ARM_LABEL[x.arm]} ${x.plus}+/${x.minus}−`).join(", ")}; ${exploring ? `exploring ${ARM_LABEL[arm]} this time (favourite: ${ARM_LABEL[s.favourite]})` : `${ARM_LABEL[arm]} drew highest`}.`,
  };
}

/** The one line on a proposal. */
export const choiceLine = (c: Pick<Choice, "arm" | "rate" | "n" | "how" | "alternatives">) =>
  `Chose ${ARM_LABEL[c.arm]}: worked ${c.rate}% across ${c.n} past cases${c.how === "default" ? ` (${EARLY_SIGNAL.toLowerCase()}: default)` : ""}.` +
  (c.how === "best" && c.alternatives?.length ? ` The best so far, never an experiment; a person can choose another: ${altText(c.alternatives)}.` : "");

/** Which decision points a proposal makes: the at-risk plan change; every reminder (send time + tone). */
export function decisionsFor(p: { kind: string; reason: string }): DecisionId[] {
  if (p.kind === "plan_change" && p.reason === "adaptive_journey") return ["at_risk"];
  if (p.kind === "reminder") return ["reminder_time", "reminder_tone"];
  return [];
}

// ------------------------------------------------------------------ the probability log (in the run trace)
/** One strategy choice, as logged: the decision point, every strategy with its chance, the one chosen and its chance
 *  (1 for the at-risk intervention, which never explores), when, and until when its result is watched. Logged so the
 *  policy can be evaluated offline later (inverse propensity scoring). */
export interface StrategyLogEntry {
  decision: DecisionId;
  options: { arm: string; p: number }[];
  arm: string;
  propensity: number;
  at: string;
  window_end: string;
  joiner_id: string;
  nudge_id: string;
}
const SHORT: Record<DecisionId, string> = { at_risk: "at-risk help", reminder_time: "send time", reminder_tone: "tone", welcome_email: "welcome email" };
/** 100% only when nothing was left to chance; a sampled choice near-certain reads ">99.9%". */
const pct = (p: number) => (p === 1 ? "100%" : p > 0.999 ? ">99.9%" : `${(Math.floor(p * 1000) / 10).toFixed(1)}%`);
export function strategyLog(chosen: { nudge_id: string; joiner_id: string; strategy: Choice[] }[], today: string, at: string): StrategyLogEntry[] {
  return chosen.flatMap((c) => c.strategy.map((s) => ({ decision: s.decision, options: s.options, arm: s.arm, propensity: s.propensity, at, window_end: outcomeWindow(today), joiner_id: c.joiner_id, nudge_id: c.nudge_id })));
}
/** The trace's one line: per decision point, each strategy chosen with its chance and how many times. No names. */
export function strategyLogText(entries: StrategyLogEntry[], windowLabel: string): string {
  const parts = DECISION_ORDER.flatMap((d) => {
    const mine = entries.filter((e) => e.decision === d);
    const byArm = new Map<string, { p: number; n: number }>();
    for (const e of mine) byArm.set(e.arm, { p: e.propensity, n: (byArm.get(e.arm)?.n ?? 0) + 1 });
    return [...byArm].map(([arm, v]) => `${SHORT[d]}: ${ARM_LABEL[arm]} ${pct(v.p)}${d === "at_risk" ? " (never explores)" : ""} ×${v.n}`);
  });
  return `Logged ${entries.length} choice${entries.length === 1 ? "" : "s"} with the chance each had of being picked, to check the approach offline later: ${parts.join("; ")}. Results are watched until ${windowLabel}.`;
}

/** A stored reward event (table reward_events). `kind` choice = the strategy chosen (reward 0 while pending). */
export interface RewardEvent {
  id: string;
  kind: "choice" | "reward";
  decision: DecisionId;
  arm: string;
  nudge_id: string | null;
  joiner_id: string;
  reward: number;
  rule: string | null;
  reason: string;
  on_date: string;
  created_at: string;
  /** A choice's log: every strategy with its chance of being chosen, the chosen one's chance, and the last day of its
   *  outcome window (null on rewards and on older rows). */
  options?: { arm: string; p: number }[] | null;
  propensity?: number | null;
  window_end?: string | null;
}
export const liveCases = (events: Pick<RewardEvent, "kind" | "decision" | "arm" | "reward">[]): Case[] => events.filter((e) => e.kind === "reward" && e.reward !== 0).map((e) => ({ decision: e.decision, arm: e.arm, reward: e.reward, source: "live" }));
