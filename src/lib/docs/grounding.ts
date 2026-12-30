// Partial grounding for Ask Pravah. A question can have several parts ("Can I work from home in my first month, and
// how many sick days do I get?"): each part is searched on its own, in the documents AND the HR-approved FAQ (answers
// HR wrote and approved for anonymous questions). Parts the sources cover are answered with their citation; only the
// parts they don't cover get "I don't know — ask {owner}". Pure, offline, unit-tested (and covered by the eval set).
import type { FaqItem } from "../anon";
import type { DocumentRow } from "../types";
import { searchDocs, tokenize } from "./search";

/** The title FAQ answers are cited under. */
export const FAQ_TITLE = "HR-approved FAQ";
export const FAQ_DOC_ID = "faq";

// A new part starts at "?" / ";" or at "and / also / plus" followed by a question word: "…first month, and how many…".
const QUESTION_START = "(?:how|what|what's|whats|when|where|who|whom|which|why|can|could|do|does|did|is|are|am|should|will|would|may|must|has|have)";
const SPLIT = new RegExp(`\\s*[?;]+\\s*|\\s*,?\\s+(?:and|also|plus|and also)\\s+(?=${QUESTION_START}\\b)`, "i");

/** The question's parts, in order. A part with no topic words ("and also?") joins the one before it. */
export function splitQuestion(question: string): string[] {
  const raw = question
    .split(SPLIT)
    .map((p) => p.trim().replace(/^[,.\s]+|[,.\s]+$/g, ""))
    .filter(Boolean);
  const parts: string[] = [];
  for (const p of raw) {
    if (parts.length && tokenize(p).length === 0) parts[parts.length - 1] += ` ${p}`;
    else parts.push(p);
  }
  return parts.length ? parts : [question.trim()];
}

/** The FAQ as one citable source: one passage per answered question (question and HR's reply on one line). */
export function faqDocument(faq: FaqItem[], owner: string): DocumentRow | null {
  if (!faq.length) return null;
  const body = faq.map((f) => `- ${f.question.trim()} ${f.reply.replace(/\s+/g, " ").trim()}`).join("\n");
  return { id: FAQ_DOC_ID, title: FAQ_TITLE, kind: "policy", department: null, owner, body } as DocumentRow;
}

export interface PartResult {
  question: string;
  grounded: boolean;
  passages: { document: string; text: string }[];
  /** For a part the sources don't cover: exactly what to say. */
  if_not_grounded_say?: string;
}

export interface Grounding {
  parts: PartResult[];
  /** At least one part is covered. */
  grounded: boolean;
  /** Every covered passage, deduplicated, in part order (what gets cited). */
  passages: { document: string; text: string }[];
  /** Nothing is covered: the one "I don't know" line (the closest owner of the first part). */
  if_not_grounded_say?: string;
}

/** Search every part of `question` in `docs` + the FAQ. One part → the same result as a plain document search. */
export function groundQuestion(docs: DocumentRow[], faq: FaqItem[], question: string, fallbackOwner: string): Grounding {
  const faqDoc = faqDocument(faq, fallbackOwner);
  const sources = faqDoc ? [...docs, faqDoc] : docs;
  const split = splitQuestion(question);
  const parts: PartResult[] = split.map((part) => {
    let r = searchDocs(sources, part, fallbackOwner);
    // A short part can lose its subject when split off ("…, and how many do I get?"): try it with the whole question.
    if (!r.grounded && split.length > 1 && tokenize(part).length < 2) r = searchDocs(sources, question, fallbackOwner);
    return {
      question: part,
      grounded: r.grounded,
      passages: r.hits.map((h) => ({ document: h.title, text: h.text })),
      if_not_grounded_say: r.grounded ? undefined : `I don't know — ask ${r.askOwner}.`,
    };
  });
  const seen = new Set<string>();
  const passages = parts.flatMap((p) => p.passages).filter((p) => !seen.has(p.text) && (seen.add(p.text), true));
  const grounded = parts.some((p) => p.grounded);
  return { parts, grounded, passages, if_not_grounded_say: grounded ? undefined : parts[0]?.if_not_grounded_say };
}

/**
 * The guard for a partly grounded answer: every uncovered part must say "I don't know — ask {owner}". If the model left
 * one out, the line is added (with the part, so it's clear which one), so an uncovered part is never silently answered.
 */
export function withUncoveredParts(answer: string, g: Pick<Grounding, "parts">): string {
  const missing = g.parts.filter((p) => !p.grounded && p.if_not_grounded_say && !answer.includes(p.if_not_grounded_say));
  if (!missing.length) return answer;
  return [answer.trimEnd(), ...missing.map((p) => `- **${capitalise(p.question)}?** ${p.if_not_grounded_say}`)].join("\n");
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
