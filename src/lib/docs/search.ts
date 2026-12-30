// Grounded document search: BM25 over small passages (one bullet / table row / paragraph each), in code, no embeddings.
// Every passage keeps its document's title and owner, so answers can cite the title, or say
// "I don't know — ask {owner}" when nothing relevant enough is found. Pure and unit-tested.
import type { DocumentRow } from "../types";

export const SEARCH = {
  K1: 1.4,
  B: 0.75,
  TITLE_BOOST: 1.5, // title words count extra: "leave" in "Leave policy summary"
  TOP_K: 4,
  /** Below this, a hit is noise. */
  MIN_SCORE: 1.2,
  /** IDF-weighted share of the question's meaningful words one passage (with its title) must contain. */
  MIN_COVERAGE: 0.75,
  /** Hits scoring below this share of the best hit are dropped as noise. */
  RELATIVE_CUTOFF: 0.4,
  /** "Possible document gap: <doc>" names a document only when its best passage covers at least this share of the
   *  question's topic words (IDF-weighted) — below it the match is a stray word ("late" → a learning path). */
  RELEVANT_COVERAGE: 0.5,
} as const;

const STOP = new Set(
  "a an and are as at be by can could do does for from get got had has have how i if in is it its me my of on or our should so than that the their them then there these they this to up us was we what when where which who whom why will with would you your yours please tell know about any need want am also just more much many after before during into out off over under again any some such only own same too very".split(" "),
);
// Words that shape a question but don't carry its topic: they never decide whether the docs answer it.
const QUESTION_WORDS = new Set(
  (
    "due deadline date dates time timeline schedule when completion complete finish start begin detail details info information requirement requirements required contact reach ask find allow allowed policy policies rule rules process procedure apply help receive give get pickup collect long soon first take" +
    // who the question is about, and how it is asked ("does a new joiner get…", "who handles…", "when is … open"):
    " new joiner joiners employee employees someone handle handles request requests open set setup"
  )
    .split(" ")
    .map(stem),
);
// A few onboarding synonyms so plain questions find the right words.
const SYNONYMS: Record<string, string> = {
  holiday: "leave", holidays: "leave", vacation: "leave", pto: "leave", sick: "sick", off: "leave",
  harassment: "posh", computer: "laptop", notebook: "laptop", password: "passwords", login: "accounts",
  salary: "payroll", pay: "payroll", payslip: "payroll", wifi: "vpn", privacy: "pii", personal: "pii",
  complaint: "complaints", gift: "gifts", bribe: "bribes", tech: "technology",
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[`*#|>_[\]()]/g, " ")
    .split(/[^a-z0-9₹]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => SYNONYMS[w] ?? w)
    .map(stem);
}

/** Tiny suffix stemmer — enough for "trainings/training/trained" or "policies/policy". */
function stem(w: string): string {
  let s = w;
  // plural first, then verb endings, then a trailing "e": trainings → training → train; declared → declar.
  if (s.length > 5 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  if (s.length > 4 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

export interface Passage {
  docId: string;
  title: string;
  owner: string;
  text: string; // markdown-free, one line
}

export function passagesOf(doc: DocumentRow): Passage[] {
  return doc.body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !/^\|?[-| ]+\|?$/.test(l) && !/^\|\s*Need\s*\|/.test(l))
    .map((l) => ({
      docId: doc.id,
      title: doc.title,
      owner: doc.owner,
      text: l.replace(/^[-*\d.]+\s*/, "").replace(/\*\*/g, "").replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " — "),
    }));
}

export interface Hit extends Passage {
  score: number;
}

export interface SearchResult {
  query: string;
  hits: Hit[];
  /** Share of meaningful query words found in the hits (0–1). */
  coverage: number;
  /** True when the hits are relevant enough to answer from. */
  grounded: boolean;
  /** Who to ask when not grounded: the owner of the closest document, else the fallback. */
  askOwner: string;
  /** Topic words that appear in no document at all. */
  missing: string[];
  /** Title of the document with the best-scoring passage (even when not grounded), or null if nothing matched. */
  closestTitle: string | null;
  /** closestTitle, but only when that passage is clearly about the question (score ≥ MIN_SCORE and it covers
   *  ≥ RELEVANT_COVERAGE of the topic words); otherwise null — "no document covers this". */
  relevantTitle: string | null;
}

export function searchDocs(docs: DocumentRow[], query: string, fallbackOwner = "your People Partner"): SearchResult {
  const passages = docs.flatMap(passagesOf);
  const docTokens = passages.map((p) => tokenize(p.text));
  const titleTokens = passages.map((p) => tokenize(p.title));
  const N = passages.length || 1;
  const avgLen = docTokens.reduce((s, t) => s + t.length, 0) / N || 1;
  const df = new Map<string, number>();
  docTokens.forEach((toks, i) => new Set([...toks, ...titleTokens[i]]).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));

  const q = [...new Set(tokenize(query))];
  const idf = (term: string) => {
    const n = df.get(term) ?? 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  const scored: Hit[] = passages.map((p, i) => {
    let score = 0;
    for (const term of q) {
      const tf = docTokens[i].filter((t) => t === term).length + (titleTokens[i].includes(term) ? SEARCH.TITLE_BOOST : 0);
      if (!tf) continue;
      score += (idf(term) * tf * (SEARCH.K1 + 1)) / (tf + SEARCH.K1 * (1 - SEARCH.B + (SEARCH.B * docTokens[i].length) / avgLen));
    }
    return { ...p, score: Math.round(score * 100) / 100 };
  });

  // Grounding: (1) every topic word exists somewhere in the docs, (2) one passage covers most of the question.
  const topic = q.filter((t) => !QUESTION_WORDS.has(t));
  const missing = topic.filter((t) => !df.has(t));
  const weight = topic.reduce((s, t) => s + idf(t), 0) || 1;
  const coverageOf = (i: number) => {
    const have = new Set([...docTokens[i], ...titleTokens[i]]);
    return topic.reduce((s, t) => s + (have.has(t) ? idf(t) : 0), 0) / weight;
  };
  const order = scored.map((h, i) => ({ h, i })).sort((a, b) => b.h.score - a.h.score);
  const best = order[0]?.h.score ?? 0;
  const ranked = order.filter(({ h }) => h.score >= SEARCH.MIN_SCORE && h.score >= best * SEARCH.RELATIVE_CUTOFF).slice(0, SEARCH.TOP_K);
  const coverage = topic.length ? Math.max(0, ...ranked.map(({ i }) => coverageOf(i))) : 0;
  const grounded = ranked.length > 0 && missing.length === 0 && coverage >= SEARCH.MIN_COVERAGE;
  const closestAt = order.find(({ h }) => h.score > 0);
  const closest = closestAt?.h;
  const relevant = !!closestAt && topic.length > 0 && closestAt.h.score >= SEARCH.MIN_SCORE && coverageOf(closestAt.i) >= SEARCH.RELEVANT_COVERAGE;
  return {
    query,
    hits: grounded ? ranked.map(({ h }) => h) : [],
    coverage: Math.round(coverage * 100) / 100,
    grounded,
    askOwner: closest?.owner ?? fallbackOwner,
    missing,
    closestTitle: closest?.title ?? null,
    relevantTitle: relevant ? closest!.title : null,
  };
}

/** Distinct document titles of a result, in rank order — what the UI cites. */
export function citedTitles(r: SearchResult): { docId: string; title: string }[] {
  const seen = new Map<string, string>();
  for (const h of r.hits) if (!seen.has(h.docId)) seen.set(h.docId, h.title);
  return [...seen].map(([docId, title]) => ({ docId, title }));
}
