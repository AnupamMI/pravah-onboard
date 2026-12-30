// "Ask HR anything, anonymously": the rules. Pure and unit-tested; the server route and the UI share it.
//
// What is stored for a question — and nothing else: the text, the simulated DAY it was asked (no time of day, so it
// can't be matched against someone's activity), the department only if at least ANON.MIN_DEPT_GROUP joiners share
// it, a status, and HR's public reply. The request body carries only the question and department — no user id,
// email, session or browser-tab id, and no Referer (the page URL holds ?as=). Nothing identifying is stored. The
// network address arrives with every HTTP request: the app reads it only for the daily throttle (a database counter
// keyed by a daily-salted HMAC of it; the address is never stored); the hosting platform's own request logs are outside the app.
//
// Safety: a question about harassment, POSH, abuse, threats or self-harm is never stored or queued as a normal
// question and never reaches the public FAQ. The person sees the Internal Committee route and support instead.
import { z } from "zod";
import { searchDocs, tokenize } from "./docs/search";
import type { DocumentRow, Employee } from "./types";

export const ANON = {
  /** A department is stored only if at least this many joiners share it; otherwise null. */
  MIN_DEPT_GROUP: 3,
  MIN_LEN: 8,
  MAX_LEN: 500,
  /** TF-IDF cosine similarity at or above which two questions count as "the same question". */
  SIMILARITY: 0.25,
  /** A group needs this many questions to show as recurring. */
  RECURRING_MIN: 2,
} as const;

/**
 * The request body for asking. Anonymous on purpose: there is no actor, session or tab field, and zod drops
 * unknown keys, so even a client that sent its id couldn't get it stored.
 */
export const AskBody = z.object({ question: z.string().min(1).max(700), department: z.string().max(80).nullable().optional() });

export type AnonStatus = "ai_answered" | "pending" | "answered" | "hidden" | "held";

/** The full row. Read only on the server (RLS: no anon access) and by HR through /api/questions. */
export interface AnonQuestion {
  id: string;
  question: string;
  /** Simulated date, day only. */
  created_at: string;
  department: string | null;
  status: AnonStatus;
  reply: string | null;
  replied_at: string | null; // simulated date of HR's reply (time travel)
  /** Triage agent (src/lib/triage.ts). Optional so older rows still read. */
  triage?: "answered_by_docs" | "needs_hr" | "spam_or_abuse" | null;
  triage_reason?: string | null;
  triage_source?: "rules" | "llm" | null;
  answered_from?: string | null;
  /** AI-drafted reply for HR. Never public: HR approves (and may edit) before anything is published. */
  draft_reply?: string | null;
  /** This question plus similar ones merged into it ("Me too"). */
  me_too?: number;
  topic?: string | null;
  /** Triage decisions waiting for the next agent run's board — plain labels, no question text. */
  board_queue?: string[];
}

/** What every joiner may browse: answered questions only, never hidden or unanswered ones. */
export interface FaqItem {
  id: string;
  question: string;
  reply: string;
  department: string | null;
  replied_at: string;
}

// Harassment, POSH, abuse, threats, self-harm. Word starts, so "harassed", "abusive", "threatening" also match.
const SAFETY = /\b(harass|posh\b|sexual|molest|abus|assault|bully|bullie|threat|stalk|grop|retaliat|unsafe|violen|suicid|self[- ]?harm|kill (my|him|her|them)sel|hurt (my|him|her|them)sel|end (my|it all)|want to die|don'?t want to live|hopeless)/i;

export function isSafetyQuestion(text: string): boolean {
  return SAFETY.test(text);
}

/** What the person sees instead of a normal answer. Nothing about the question is stored. */
export const SAFETY_ROUTE = {
  title: "This deserves a confidential, human route",
  text: "Questions about harassment, abuse, threats or your safety aren't handled by this question box, and what you typed has not been saved or sent anywhere. Please use one of these confidential routes instead:",
  routes: [
    { label: "Internal Committee (POSH)", detail: "Write to ic@acevector.example — confidential; the IC must complete an inquiry within 90 days, and retaliation is itself misconduct." },
    { label: "Meera Joshi, People Partner", detail: "meera@acevector.example — you can ask for a private conversation." },
    { label: "Anonymous ethics line", detail: "ethics@acevector.example" },
    { label: "If you are in danger or thinking about harming yourself", detail: "Call 112 (emergency) or Tele-MANAS 14416 (free, 24×7 mental-health support in India). You don't have to go through this alone." },
  ],
} as const;

/** The department to store: only if at least MIN_DEPT_GROUP joiners share it, so a small team can't be singled out. */
export function departmentToStore(department: string | null | undefined, employees: Pick<Employee, "role" | "department">[]): string | null {
  if (!department) return null;
  const n = employees.filter((e) => e.role === "joiner" && e.department === department).length;
  return n >= ANON.MIN_DEPT_GROUP ? department : null;
}

/** Public FAQ: answered questions only (never pending, AI-answered or hidden), newest reply first. */
export function publicFaq(rows: AnonQuestion[], today: string): FaqItem[] {
  return rows
    .filter((r) => r.status === "answered" && r.reply && r.replied_at && String(r.replied_at).slice(0, 10) <= today)
    .map((r) => ({ id: r.id, question: r.question, reply: r.reply!, department: r.department, replied_at: String(r.replied_at).slice(0, 10) }))
    .sort((a, b) => b.replied_at.localeCompare(a.replied_at));
}

// ------------------------------------------------------------------ recurring questions (TF-IDF)
export function vectors(texts: string[]): Map<string, number>[] {
  const toks = texts.map((t) => tokenize(t));
  const df = new Map<string, number>();
  toks.forEach((ts) => new Set(ts).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));
  const n = texts.length;
  return toks.map((ts) => {
    const v = new Map<string, number>();
    for (const t of ts) v.set(t, (v.get(t) ?? 0) + 1);
    for (const [t, tf] of v) v.set(t, tf * (1 + Math.log((1 + n) / (1 + (df.get(t) ?? 0)))));
    return v;
  });
}
export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  for (const [t, x] of a) dot += x * (b.get(t) ?? 0);
  const na = Math.sqrt([...a.values()].reduce((s, x) => s + x * x, 0));
  const nb = Math.sqrt([...b.values()].reduce((s, x) => s + x * x, 0));
  return na && nb ? dot / (na * nb) : 0;
}

export interface RecurringQuestion {
  /** The shortest question of the group, as its label. */
  sample: string;
  count: number;
  /** How many of them the documents could not answer. */
  unanswered: number;
  /** Set when most of the group wasn't covered by the documents: the closest document if it's clearly about the
   *  question (searchDocs' relevantTitle), else null — "no document covers this". */
  gap: { doc: string | null } | null;
  ids: string[];
}

/** Groups similar questions (TF-IDF cosine ≥ ANON.SIMILARITY, average linkage), biggest groups first. */
export function recurringQuestions(rows: Pick<AnonQuestion, "id" | "question" | "status" | "me_too">[], docs: DocumentRow[]): RecurringQuestion[] {
  // Oldest first, so the (greedy) grouping is the same whichever order the caller passes.
  const list = rows.filter((r) => r.status !== "hidden" && r.status !== "held").sort((a, b) => String((a as { created_at?: string }).created_at ?? "").localeCompare(String((b as { created_at?: string }).created_at ?? "")) || a.id.localeCompare(b.id));
  const vec = vectors(list.map((r) => r.question));
  const groups: number[][] = [];
  list.forEach((_, i) => {
    let best = -1;
    let bestSim = 0;
    groups.forEach((g, gi) => {
      const sim = g.reduce((s, j) => s + cosine(vec[i], vec[j]), 0) / g.length;
      if (sim > bestSim) [best, bestSim] = [gi, sim];
    });
    if (best >= 0 && bestSim >= ANON.SIMILARITY) groups[best].push(i);
    else groups.push([i]);
  });
  const approved = docs.filter((d) => d.approved !== false);
  return groups
    .filter((g) => g.reduce((s, i) => s + Math.max(1, list[i].me_too ?? 1), 0) >= ANON.RECURRING_MIN)
    .map((g) => {
      const qs = g.map((i) => list[i]);
      const weight = (q: (typeof qs)[number]) => Math.max(1, q.me_too ?? 1); // merged "Me too"s count as asks
      const unanswered = qs.filter((q) => q.status !== "ai_answered").reduce((s, q) => s + weight(q), 0);
      const count = qs.reduce((s, q) => s + weight(q), 0);
      const sample = [...qs].sort((a, b) => a.question.length - b.question.length)[0].question;
      let gap: RecurringQuestion["gap"] = null;
      if (unanswered * 2 > count) {
        const r = searchDocs(approved, qs.map((q) => q.question).join(" "));
        gap = { doc: r.relevantTitle };
      }
      return { sample, count, unanswered, gap, ids: qs.map((q) => q.id) };
    })
    .sort((a, b) => b.count - a.count || b.unanswered - a.unanswered);
}

/** One line for the Insight agent's summary (no question text beyond the group label). */
export function recurringLine(groups: RecurringQuestion[]): string | null {
  if (!groups.length) return null;
  const top = groups.slice(0, 2).map((g) => `“${g.sample}” ×${g.count}${g.gap ? ` (possible document gap: ${g.gap.doc ?? "no document covers it"})` : ""}`);
  return `Recurring anonymous questions: ${top.join("; ")}.`;
}
