// Expectation check — expectation vs reality. Pure rules.
// The joiner answers three questions before Day 0 (again inside the Day-30 survey, plus "How close is the role to
// what you expected?"). The rules compare the answers with the manager's success measures and decide the status
// (aligned / partly aligned / gap) — that status is what the health score and the agents use. The LLM only words the
// summary and picks the differences to quote, and every quote must appear word for word in the answers it compares.
import type { Answers, Feedback } from "./types";

export const EXPECT = {
  /** Share of the success-measure terms the joiner's expectations mention. */
  ALIGNED_MIN: 0.4,
  PARTLY_MIN: 0.2,
  /** Day-30 "How close is the role to what you expected?" at or below this → gap; at this + 1 → at most partly. */
  ROLE_MATCH_GAP_MAX: 2,
  /** Health points for a gap. */
  GAP_POINTS: 10,
  ANSWER_MAX: 400,
} as const;

export const EXPECTATION_QUESTIONS = [
  { key: "work", q: "What do you expect to work on in your first 90 days?" },
  { key: "success", q: "What would success look like to you?" },
  { key: "unsure", q: "What are you most unsure about?" },
] as const;
export const ROLE_MATCH_Q = "How close is the role to what you expected?";
export type ExpectationKey = (typeof EXPECTATION_QUESTIONS)[number]["key"];

export type AlignmentStatus = "aligned" | "partly" | "gap";
export const ALIGNMENT_LABEL: Record<AlignmentStatus, string> = { aligned: "Aligned", partly: "Partly aligned", gap: "Gap" };

export interface Difference {
  /** Quoted from the joiner's answers (empty when the difference is something the joiner didn't mention). */
  expected: string;
  /** Quoted from the manager's success measures. */
  measures: string;
}

export interface Alignment {
  status: AlignmentStatus;
  /** Share of success-measure terms mentioned in the expectations, 0–1. */
  coverage: number;
  roleMatch: number | null;
  /** Which answers were compared. */
  basis: "pre_joining" | "day30";
  expectations: Record<ExpectationKey, string>;
  measures: string;
  measuresBy: string;
  differences: Difference[];
  /** Plain-English reasons for the status (the "Why?"). */
  why: string[];
}

const STOP = new Set("a an and are as at be been but by can could do does for from get got have how i if in into is it its just know like make me more most my new not of on or our out own so some such than that the their them then there these they this to too up us was we well what when where which while who will with would you your first days day weeks week month role team work working able also each every".split(" "));

/** Content-word stems: lower-case, no stop words, crude suffix stripping (closing ~ close, hires ~ hire). */
export function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    let w = raw.replace(/(ings|ing|ies|ied|es|ed|s)$/, "");
    w = w.replace(/e$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1"); // shipping ~ ship
    if (w.length >= 3 && !STOP.has(w)) out.add(w);
  }
  return out;
}

const text = (a: Answers | null | undefined, k: string) => String(a?.[k] ?? "").trim();
const sentences = (s: string) => s.split(/(?<=[.;!?])\s+|\n+|,\s+(?=[a-z])/i).map((x) => x.trim().replace(/[.;]$/, "")).filter((x) => x.length > 2);

/** The latest expectation answers: the Day-30 survey's if given, else the pre-joining ones. */
export function latestExpectations(feedback: Feedback[], joinerId: string): { answers: Answers; basis: Alignment["basis"]; roleMatch: number | null } | null {
  const mine = feedback.filter((f) => f.employee_id === joinerId).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const d30 = mine.find((f) => f.kind === "day30_survey" && f.answers && text(f.answers, "work"));
  if (d30) {
    const rm = Number(d30.answers!.role_match);
    return { answers: d30.answers!, basis: "day30", roleMatch: Number.isFinite(rm) && rm >= 1 ? rm : null };
  }
  const pre = mine.find((f) => f.kind === "expectations" && f.answers);
  return pre ? { answers: pre.answers!, basis: "pre_joining", roleMatch: null } : null;
}

export function successMeasures(feedback: Feedback[], joinerId: string): Feedback | null {
  return feedback.filter((f) => f.employee_id === joinerId && f.kind === "success_measures" && f.text.trim()).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** Rules: the status the health score and agents use. null until both the expectations and success measures exist. */
export function alignment(feedback: Feedback[], joinerId: string, authorName: (id: string) => string = (id) => id): Alignment | null {
  const exp = latestExpectations(feedback, joinerId);
  const sm = successMeasures(feedback, joinerId);
  if (!exp || !sm) return null;
  const expectations = { work: text(exp.answers, "work"), success: text(exp.answers, "success"), unsure: text(exp.answers, "unsure") };
  const e = terms(`${expectations.work} ${expectations.success}`);
  const m = terms(sm.text);
  const hit = [...m].filter((t) => e.has(t)).length;
  const coverage = m.size ? Math.round((hit / m.size) * 100) / 100 : 0;

  const why: string[] = [`Expectations mention ${hit} of ${m.size} key terms in the success measures (${Math.round(coverage * 100)}%)`];
  let status: AlignmentStatus = coverage >= EXPECT.ALIGNED_MIN ? "aligned" : coverage >= EXPECT.PARTLY_MIN ? "partly" : "gap";
  if (exp.roleMatch !== null) {
    why.push(`Day-30 answer to “${ROLE_MATCH_Q}”: ${exp.roleMatch}/5`);
    if (exp.roleMatch <= EXPECT.ROLE_MATCH_GAP_MAX) status = "gap";
    else if (exp.roleMatch === EXPECT.ROLE_MATCH_GAP_MAX + 1 && status === "aligned") status = "partly";
  }

  // Differences: the success-measure sentences the expectations cover least (under half their terms), and the
  // expectation sentences the measures cover least — quoted as they were written.
  const share = (s: string, other: Set<string>) => {
    const t = [...terms(s)];
    return t.length ? t.filter((x) => other.has(x)).length / t.length : 1;
  };
  const leastCovered = (list: string[], other: Set<string>) => list.map((s) => ({ s, c: share(s, other) })).filter((x) => x.c < 0.5).sort((a, b) => a.c - b.c).map((x) => x.s);
  const missedMeasures = leastCovered(sentences(sm.text), e);
  const unmatchedExp = leastCovered(sentences(expectations.work), m);
  const differences: Difference[] = [];
  for (let i = 0; i < Math.max(missedMeasures.length, unmatchedExp.length) && differences.length < 3; i++) {
    if (!missedMeasures[i] && !unmatchedExp[i]) continue;
    differences.push({ expected: unmatchedExp[i] ?? "", measures: missedMeasures[i] ?? "" });
  }
  return { status, coverage, roleMatch: exp.roleMatch, basis: exp.basis, expectations, measures: sm.text, measuresBy: authorName(sm.author_id), differences, why };
}

/** One-paragraph rules summary (the fallback when the LLM is offline). */
export function rulesAlignmentSummary(a: Alignment, firstName: string): string {
  const d = a.differences[0];
  const q = (x: string) => `“${x.replace(/[.!?]+$/, "")}”`;
  const diff = d ? ` ${d.expected ? `${firstName} expected ${q(d.expected)}` : ""}${d.expected && d.measures ? "; " : ""}${d.measures ? `${d.expected ? "the" : "The"} success measures say ${q(d.measures)}` : ""}.` : "";
  const lead = a.status === "aligned" ? `${firstName}'s expectations match the success measures.` : a.status === "partly" ? `${firstName}'s expectations partly match the success measures.` : `${firstName}'s expectations and the success measures differ.`;
  return `${lead}${diff}`;
}

/** True when `quote` appears (whitespace and case normalised) in one of `sources` — used to check the LLM's quotes. */
export function quotedFrom(quote: string, sources: string[]): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
  const q = n(quote);
  return !q || sources.some((s) => n(s).includes(q));
}

export const alignmentFingerprint = (a: Alignment) => JSON.stringify([a.status, a.expectations, a.measures, a.roleMatch]);
