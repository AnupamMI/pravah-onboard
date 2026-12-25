// Document quality: which knowledge-check questions most joiners miss, per document — a sign the document may be
// unclear, not that the joiners are. Pure; the server adds a one-line AI fix (cached) with a rules fallback.
import type { DocumentRow, QuizQuestion } from "./types";

export const DOC_QUALITY = {
  /** A question needs at least this many answers before its miss rate means anything. */
  MIN_ANSWERS: 3,
  /** …and at least this share missed to be flagged. */
  MIN_MISS_PCT: 40,
  /** Questions shown per document. */
  TOP: 2,
} as const;

export interface AttemptRow {
  questions: QuizQuestion[];
  answers: (number | null)[] | null;
  submitted_at: string | null;
  on_date: string;
}

export interface MissedQuestion {
  id: string;
  q: string;
  section: string;
  quote: string;
  answers: number;
  missed: number;
  pct: number;
}

export interface UnclearDoc {
  doc_id: string;
  title: string;
  version: number;
  missed: MissedQuestion[];
  /** Rules suggestion (the server may replace it with an AI one-liner). */
  fix: string;
}

/** Most-missed questions per document (unanswered counts as missed), worst documents first. */
export function mostMissed(attempts: AttemptRow[], docs: DocumentRow[], today: string): UnclearDoc[] {
  const stats = new Map<string, MissedQuestion & { doc_id: string }>();
  for (const a of attempts) {
    if (!a.submitted_at || String(a.on_date).slice(0, 10) > today || !a.answers) continue;
    a.questions.forEach((q, i) => {
      const s = stats.get(q.id) ?? { id: q.id, doc_id: q.source.doc_id, q: q.q, section: q.source.section, quote: q.source.quote, answers: 0, missed: 0, pct: 0 };
      s.answers++;
      if (a.answers![i] !== q.answer) s.missed++;
      stats.set(q.id, s);
    });
  }
  const flagged = [...stats.values()]
    .map((s) => ({ ...s, pct: Math.round((s.missed / s.answers) * 100) }))
    .filter((s) => s.answers >= DOC_QUALITY.MIN_ANSWERS && s.pct >= DOC_QUALITY.MIN_MISS_PCT);
  const byDoc = new Map<string, typeof flagged>();
  for (const s of flagged) byDoc.set(s.doc_id, [...(byDoc.get(s.doc_id) ?? []), s]);
  return [...byDoc]
    .map(([doc_id, list]) => {
      const doc = docs.find((d) => d.id === doc_id);
      const missed = list.sort((a, b) => b.pct - a.pct || b.answers - a.answers).slice(0, DOC_QUALITY.TOP).map(({ doc_id: _d, ...m }) => (void _d, m));
      return { doc_id, title: doc?.title ?? doc_id, version: doc?.version ?? 1, missed, fix: ruleFix(missed[0]) };
    })
    .sort((a, b) => b.missed[0].pct - a.missed[0].pct);
}

export function ruleFix(m: MissedQuestion): string {
  return `Make “${m.section}” say it plainly near the top — “${m.quote}” — perhaps with a one-line example; ${m.pct}% missed “${m.q}”.`;
}
