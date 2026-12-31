// Week-4 CEO cohort questions: joiners send questions anonymously before the session; the CEO and HR see them
// grouped into themes with counts, never with names. The AI may group them (checked: every question in exactly one
// theme, short labels, no person's name); otherwise keyword grouping by rules. Counts are always computed by code.
import type { Employee } from "@/lib/types";

export const THEMES: { id: string; label: string; words: RegExp }[] = [
  { id: "career", label: "Career growth", words: /\b(career|promot\w*|grow(th)?|skills?|course|certif\w*|learn\w*|mentor\w*|move between teams|level)\b/i },
  { id: "roadmap", label: "Product roadmap", words: /\b(roadmap|product|features?|launch\w*|bets?|customers? (are )?asking|release)\b/i },
  { id: "culture", label: "Culture & ways of working", words: /\b(culture|hybrid|remote|office|values|work-?life|flexib\w*|policy|twice the size)\b/i },
  { id: "company", label: "Company direction", words: /\b(strategy|vision|funding|profit\w*|revenue|market|compet\w*|ipo|expand\w*|hiring)\b/i },
];
export const OTHER = "Other questions";

export interface Theme {
  label: string;
  count: number;
  questions: string[];
}

/** Replace any directory name (first or last, 3+ letters) with "[name]", so a question can't identify anyone. */
export function redactNames(text: string, people: Pick<Employee, "name">[]): string {
  const parts = [...new Set(people.flatMap((p) => p.name.split(" ")).filter((x) => x.length > 2))];
  return parts.reduce((t, p) => t.replace(new RegExp(`\\b${p}\\b`, "g"), "[name]"), text);
}

const sortThemes = (ts: Theme[]) => ts.filter((t) => t.count > 0).sort((a, b) => Number(a.label === OTHER) - Number(b.label === OTHER) || b.count - a.count || a.label.localeCompare(b.label));

/** Rules fallback: the first theme whose keywords match, else "Other questions". */
export function keywordThemes(questions: { id: string; question: string }[]): Theme[] {
  const by = new Map<string, string[]>();
  for (const q of questions) {
    const t = THEMES.find((x) => x.words.test(q.question))?.label ?? OTHER;
    by.set(t, [...(by.get(t) ?? []), q.question]);
  }
  return sortThemes([...by.entries()].map(([label, qs]) => ({ label, count: qs.length, questions: qs })));
}

export const themeLine = (t: Pick<Theme, "label" | "count">) => `${t.label} (${t.count})`;

export const COHORT_SYSTEM_PROMPT = [
  "You group anonymous questions for a company's CEO session into 2 to 6 themes.",
  'Input: JSON [{"id": "...", "question": "..."}]. Reply with JSON only: {"themes": [{"label": "...", "ids": ["..."]}]}.',
  "Every id goes in exactly one theme. Labels: 2 to 4 words, title case, e.g. \"Career growth\", \"Product roadmap\". Never put a person's name in a label.",
].join("\n");

/** The AI grouping is used only if every question is in exactly one theme and no label names a person. */
export function checkThemes(out: unknown, questions: { id: string; question: string }[], people: Pick<Employee, "name">[]): { ok: true; themes: Theme[] } | { ok: false; reason: string } {
  const themes = (out as { themes?: unknown })?.themes;
  if (!Array.isArray(themes) || themes.length < 1 || themes.length > 8) return { ok: false, reason: "No themes" };
  const ids = new Map(questions.map((q) => [q.id, q.question]));
  const seen = new Set<string>();
  const parts = new Set(people.flatMap((p) => p.name.split(" ")).filter((x) => x.length > 2));
  const result: Theme[] = [];
  for (const t of themes as { label?: unknown; ids?: unknown }[]) {
    const label = typeof t?.label === "string" ? t.label.trim() : "";
    if (label.length < 3 || label.length > 40) return { ok: false, reason: "Bad label" };
    if (label.split(/\s+/).some((w) => parts.has(w.replace(/[^A-Za-z'-]/g, "")))) return { ok: false, reason: "A label names a person" };
    if (!Array.isArray(t.ids) || !t.ids.length) return { ok: false, reason: `“${label}” has no questions` };
    const qs: string[] = [];
    for (const id of t.ids) {
      if (typeof id !== "string" || !ids.has(id)) return { ok: false, reason: "Unknown question id" };
      if (seen.has(id)) return { ok: false, reason: "A question is in two themes" };
      seen.add(id);
      qs.push(ids.get(id)!);
    }
    result.push({ label, count: qs.length, questions: qs });
  }
  if (seen.size !== ids.size) return { ok: false, reason: `${ids.size - seen.size} question(s) left out` };
  return { ok: true, themes: sortThemes(result) };
}
