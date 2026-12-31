// The landing page's "What's inside" as a bookshelf (src/components/Bookshelf.tsx): the same 12 items as the card
// grid (INSIDE in src/lib/landingCopy.ts — title, short line, link, illustration), plus what only the book shows: a
// longer description (inside the open book, up to 25 words), a spine colour taken from the item's illustration, and
// a height so the shelf doesn't look machine-made. Rules for the keyboard, the focus trap and opening / closing live
// here too, so they're tested without a browser.
import { INSIDE } from "./landingCopy";

type Key = (typeof INSIDE)[number]["key"];

/** Inside the open book: no 6-word limit, but at most 25 words (tested). */
export const BOOK_DESC: Record<Key, string> = {
  journey: "Every step from pre-joining to Day 90, with your status on each.",
  ai: "Six agents do the legwork. Low-risk steps run on Autopilot; anything consequential waits for a person.",
  checks: "Short AI-written quizzes with real workplace scenarios, checked by a second model and approved by HR.",
  exit: "Exit checklists, and relieving and experience letters anyone can verify.",
  relocation: "Compare areas near the office by rent and commute, with directions.",
  circle: "Commute buddies, a flat board and a cohort thread. Optional, and it shares only an area.",
  plan: "Your 22-step plan as a personal map: where you are, what's next, and what's waiting at Day 90.",
  pack: "AI writes the welcome email, manager brief, success measures and KRAs. The manager approves.",
  past: "Patterns from people who onboarded well guide mentors, learning and go-live, with sample sizes shown.",
  learn: "Every result is a +1 or −1. Agents favour what works, and people's rejections count too.",
  hrms: "A new hire in Keka, Darwinbox, greytHR or BambooHR sets up the plan, the AI pack and the meetings.",
  brief: "Each person gets their day in one short brief: joiner, manager and HR.",
};
export const BOOK_DESC_MAX_WORDS = 25;

export const INK = "#1c1b19";
export const PAPER = "#fbf8f2";
/** Spine colours: each book's accent, sampled from its illustration (teal, ochre, rust, sand), with ink or paper
 *  text — whichever reads at 4.5:1 or better (tested). */
export const SPINE: Record<Key, { bg: string; text: string }> = {
  journey: { bg: "#2f6f6c", text: PAPER },
  ai: { bg: "#d0963a", text: INK },
  checks: { bg: "#a9502f", text: PAPER },
  exit: { bg: "#2f4f4e", text: PAPER },
  relocation: { bg: "#d4b47a", text: INK },
  circle: { bg: "#3a5d5b", text: PAPER },
  plan: { bg: "#58a09b", text: INK },
  pack: { bg: "#d8c3a0", text: INK },
  past: { bg: "#8fc0bc", text: INK },
  learn: { bg: "#1f5f5b", text: PAPER },
  hrms: { bg: "#c8743a", text: INK },
  brief: { bg: "#2f6a52", text: PAPER },
};
/** Spine heights as a share of the tallest (a hand-made shelf, not a bar chart). */
const HEIGHTS = [1, 0.92, 0.97, 0.88, 0.95, 0.9, 1, 0.93, 0.86, 0.98, 0.91, 0.96];

export const BOOKS = INSIDE.map((t, i) => ({
  key: t.key,
  title: t.title,
  body: t.body,
  href: t.href,
  art: t.art,
  alt: "alt" in t ? t.alt : "",
  desc: BOOK_DESC[t.key],
  spine: SPINE[t.key],
  height: HEIGHTS[i % HEIGHTS.length],
}));
export type Book = (typeof BOOKS)[number];

/** The book's accessible name: its visible title first (voice control), then what it is and what pressing does. */
export const bookLabel = (b: Pick<Book, "title" | "body">) => `${b.title} — ${b.body} Open the book.`;

export const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// ------------------------------------------------------------------ keyboard
/** Arrow keys across the shelf (left/right, and up/down on the carousel), Home / End; wraps around. */
export function nextBook(index: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Tab inside the open book: from the last focusable back to the first (Shift+Tab the other way); null = let it be. */
export function trapFocus(index: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (!shift && index >= count - 1) return 0;
  if (shift && index <= 0) return count - 1;
  if (index < 0) return 0;
  return null;
}

// ------------------------------------------------------------------ open / close
export type ShelfState = { open: Key | null; phase: "closed" | "opening" | "open" | "closing"; returnTo: Key | null };
export type ShelfAction = { type: "open"; key: Key } | { type: "opened" } | { type: "close" } | { type: "closed" };
export const SHELF_CLOSED: ShelfState = { open: null, phase: "closed", returnTo: null };

/** One book at a time; while one is moving, other clicks wait. Closing remembers which book to give focus back to. */
export function shelfReducer(s: ShelfState, a: ShelfAction): ShelfState {
  switch (a.type) {
    case "open":
      return s.phase === "closed" ? { open: a.key, phase: "opening", returnTo: a.key } : s;
    case "opened":
      return s.phase === "opening" ? { ...s, phase: "open" } : s;
    case "close":
      return s.phase === "open" || s.phase === "opening" ? { ...s, phase: "closing" } : s;
    case "closed":
      return s.phase === "closing" ? { open: null, phase: "closed", returnTo: s.returnTo } : s;
  }
}

// ------------------------------------------------------------------ colour
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two hex colours. */
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
