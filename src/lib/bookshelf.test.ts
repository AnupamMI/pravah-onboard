import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Bookshelf } from "@/components/Bookshelf";
import { BOOK_DESC, BOOK_DESC_MAX_WORDS, BOOKS, bookLabel, contrast, nextBook, SHELF_CLOSED, shelfReducer, spineText, trapFocus, words, type ShelfState } from "./bookshelf";
import { INSIDE } from "./landingCopy";

// The landing page's "What's inside" as a 3D bookshelf (src/components/Bookshelf.tsx), with the card grid kept as
// the reduced-motion version.
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const page = read("src", "app", "page.tsx");
const shelfSrc = read("src", "components", "Bookshelf.tsx");
const css = read("src", "app", "globals.css");
const shelfCss = css.slice(css.indexOf('"What\'s inside" bookshelf'));
const html = renderToStaticMarkup(createElement(Bookshelf));

describe("bookshelf: the 12 books", () => {
  it("are the 12 'What's inside' items, in order, with the same titles, short lines, links and pictures", () => {
    expect(BOOKS).toHaveLength(12);
    expect(BOOKS.map((b) => [b.key, b.title, b.body, b.href, b.art])).toEqual(INSIDE.map((t) => [t.key, t.title, t.body, t.href, t.art]));
    for (const b of BOOKS) expect(existsSync(join(process.cwd(), "public", b.art))).toBe(true);
  });

  it("render as 12 real buttons on the shelf and 12 on the phone row, each named by its title", () => {
    for (const attr of ["data-book", "data-cover"]) {
      const keys = [...html.matchAll(new RegExp(`<button[^>]*${attr}="([a-z]+)"`, "g"))].map((m) => m[1]);
      expect(keys).toEqual(BOOKS.map((b) => b.key));
    }
    for (const b of BOOKS) {
      const label = bookLabel(b).replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
      expect(html.split(`aria-label="${label}"`).length - 1).toBe(2);
      expect(bookLabel(b).startsWith(b.title)).toBe(true); // the visible title first (voice control)
      expect(html).toContain(`>${b.title.replace(/&/g, "&amp;").replace(/'/g, "&#x27;")}</span>`); // on the spine
    }
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(24);
    expect(html).not.toContain('role="dialog"'); // closed until a book is opened
  });

  it("open on a 'Try it' link to the card's own deep link", () => {
    expect(shelfSrc).toContain("<Link href={book.href}");
    expect(shelfSrc).toMatch(/Try it <ArrowRight/);
  });

  it("show the illustration on the left page and the title + long description on the right", () => {
    expect(shelfSrc).toMatch(/book-cover-back">\s*<Image src=\{book\.art\}/);
    expect(shelfSrc).toContain("<h2 id={titleId}");
    expect(shelfSrc).toContain("{book.desc}");
    expect(shelfSrc).toContain('aria-labelledby={titleId}');
  });
});

describe("bookshelf: in-book descriptions", () => {
  it("one per book, longer than the short line, at most 25 words", () => {
    expect(Object.keys(BOOK_DESC).sort()).toEqual(INSIDE.map((t) => t.key).sort());
    for (const b of BOOKS) {
      expect(words(b.desc), b.key).toBeLessThanOrEqual(BOOK_DESC_MAX_WORDS);
      expect(words(b.desc), b.key).toBeGreaterThan(words(b.body));
    }
    expect(BOOK_DESC_MAX_WORDS).toBe(25);
  });

  it("are the agreed wording", () => {
    expect(BOOK_DESC.ai).toBe("Six agents: rules decide, AI writes and explains. Low-risk steps run on Autopilot; anything consequential waits for a person.");
    expect(BOOK_DESC.hrms).toBe("Receives new hires from any HRMS; adapters for Keka, Darwinbox, greytHR and BambooHR set up the plan, the AI pack and the meetings.");
    expect(BOOK_DESC.learn).toBe("Every result is a +1 or −1. Agents favour what works, and people's feedback counts.");
  });

  it("the short lines on the spine and cover keep the 6-word limit", () => {
    // One exception: the HRMS book says exactly what it does (receives; adapters), pinned word for word.
    for (const b of BOOKS.filter((x) => x.key !== "hrms")) expect(words(b.body), b.key).toBeLessThanOrEqual(6);
    expect(BOOKS.find((x) => x.key === "hrms")!.body).toBe("Receives new hires from any HRMS; adapters for Keka, Darwinbox, greytHR and BambooHR.");
  });
});

describe("bookshelf: open and close", () => {
  const opened = (s: ShelfState) => shelfReducer(s, { type: "opened" });
  it("opens one book at a time and ignores clicks while it moves", () => {
    const s1 = shelfReducer(SHELF_CLOSED, { type: "open", key: "checks" });
    expect(s1).toEqual({ open: "checks", phase: "opening", returnTo: "checks" });
    expect(shelfReducer(s1, { type: "open", key: "exit" })).toBe(s1);
    const s2 = opened(s1);
    expect(s2.phase).toBe("open");
    expect(shelfReducer(s2, { type: "open", key: "exit" })).toBe(s2);
  });

  it("closes (× / Esc / outside click all send 'close') and remembers the book to give focus back to", () => {
    const s = shelfReducer(opened(shelfReducer(SHELF_CLOSED, { type: "open", key: "past" })), { type: "close" });
    expect(s.phase).toBe("closing");
    const done = shelfReducer(s, { type: "closed" });
    expect(done).toEqual({ open: null, phase: "closed", returnTo: "past" });
    // Esc while it's still opening closes too; 'closed' out of turn changes nothing.
    expect(shelfReducer(shelfReducer(SHELF_CLOSED, { type: "open", key: "ai" }), { type: "close" }).phase).toBe("closing");
    expect(shelfReducer(SHELF_CLOSED, { type: "closed" })).toBe(SHELF_CLOSED);
  });

  it("wires ×, Esc and the backdrop to close, and returns focus to the book it came from", () => {
    expect(shelfSrc).toContain('if (e.key === "Escape")');
    expect(shelfSrc).toContain('className="book-backdrop" onClick={onClose}');
    expect(shelfSrc).toMatch(/book-close[^>]*onClick=\{onClose\}/);
    expect(shelfSrc).toContain('aria-label={`Close the book: ${book.title}`}');
    expect(shelfSrc).toContain('if (state.phase === "closed" && state.returnTo) source?.el.focus({ preventScroll: true });');
    expect(shelfSrc).toContain('role="dialog" aria-modal="true"');
  });
});

describe("bookshelf: keyboard", () => {
  it("arrow keys move across the shelf and wrap; Home / End jump", () => {
    expect(nextBook(0, "ArrowRight", 12)).toBe(1);
    expect(nextBook(11, "ArrowRight", 12)).toBe(0);
    expect(nextBook(0, "ArrowLeft", 12)).toBe(11);
    expect(nextBook(4, "ArrowDown", 12)).toBe(5);
    expect(nextBook(4, "ArrowUp", 12)).toBe(3);
    expect(nextBook(7, "Home", 12)).toBe(0);
    expect(nextBook(2, "End", 12)).toBe(11);
    expect(nextBook(2, "Enter", 12)).toBeNull(); // Enter is the button's own: it opens the book
    expect(nextBook(0, "ArrowRight", 0)).toBeNull();
  });

  it("Tab stays inside the open book", () => {
    expect(trapFocus(2, 3, false)).toBe(0); // last → first
    expect(trapFocus(0, 3, true)).toBe(2); // first ← last
    expect(trapFocus(1, 3, false)).toBeNull(); // the browser moves it
    expect(trapFocus(-1, 3, false)).toBe(0); // focus outside → back in
    expect(shelfSrc).toContain("trapFocus(els.indexOf(document.activeElement as HTMLElement), els.length, e.shiftKey)");
  });

  it("each row handles the arrows, and Tab reaches every book", () => {
    expect(shelfSrc.match(/onKeyDown=\{arrows\}/g)).toHaveLength(2);
    expect(html).not.toContain("tabindex=\"-1\"");
  });
});

describe("bookshelf: reduced motion, phones, look and weight", () => {
  it("reduced motion shows the card grid instead of the shelf (CSS only, so nothing jumps)", () => {
    expect(page).toContain("<Bookshelf />");
    expect(page).toMatch(/<ul className="inside-grid mt-4 hidden grid-cols-1 gap-4 motion-reduce:grid[^"]*" data-inside-grid>/);
    expect(html).toMatch(/^<div class="bookshelf mt-4 motion-reduce:hidden" data-bookshelf="true">/);
    // The grid still holds all 12 cards with their links.
    expect(page).toMatch(/data-inside-grid>\s*\{INSIDE\.map/);
    expect(shelfCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.shelf-slot \{ animation: none; \}/);
  });

  it("below 768px the shelf becomes a swipeable row of covers (scroll-snap)", () => {
    expect(shelfCss).toMatch(/@media \(max-width: 767px\) \{\s*\.shelf-stage \{ display: none; \}\s*\.shelf-carousel \{[^}]*scroll-snap-type: x mandatory/);
    expect(shelfCss).toContain(".shelf-cover-slot { flex: none; scroll-snap-align: start; }");
  });

  it("idle sway, hover / focus lift, CSS only — no 3D library, no gradients", () => {
    expect(shelfCss).toContain("animation: shelf-sway 7s ease-in-out infinite");
    expect(shelfCss).toMatch(/\.shelf-book:hover \.shelf-body, \.shelf-book:focus-visible \.shelf-body \{ transform: translateY\(-14px\); \}/);
    expect(shelfSrc).not.toMatch(/from "(three|@react-three\/[a-z]+|gsap)"/);
    expect(shelfCss.slice(0, shelfCss.indexOf("@media (prefers-reduced-motion"))).not.toMatch(/gradient\(|backdrop-filter|blur\(/);
  });

  it("spine text reads at 4.5:1 or better on all 12 colours, picked from the spine (light on dark, dark on light)", () => {
    expect(new Set(BOOKS.map((b) => b.spine.bg)).size).toBe(12);
    for (const b of BOOKS) {
      expect(contrast(b.spine.bg, b.spine.text), b.key).toBeGreaterThanOrEqual(4.5);
      expect(b.spine.text, b.key).toBe(spineText(b.spine.bg));
    }
    expect(spineText("#1f5f5b")).toBe("#fbf8f2"); // dark teal → paper
    expect(spineText("#d8c3a0")).toBe("#1c1b19"); // sand → ink
  });
  it("no pale strip on the spines: nothing drawn behind or across the titles", () => {
    expect(shelfCss).not.toMatch(/\.shelf-spine::(before|after)/);
    expect(shelfCss).not.toMatch(/\.shelf-title \{[^}]*background/);
  });
  it("tops and sides: one fixed oblique view, attached to the spine's edges, the same at every height", () => {
    // Fixed depth; no perspective (which shifted each book's top by its place on the shelf) and no 3D rotation.
    expect(shelfCss).toContain("--d: 12px;");
    expect(shelfCss.slice(0, shelfCss.indexOf(".shelf-plank"))).not.toMatch(/perspective|preserve-3d|rotateX|rotateY/);
    const rule = (sel: string) => shelfCss.match(new RegExp(`\\${sel} \\{([^}]*)\\}`))![1];
    // The top's bottom edge is the spine's top edge; it leans right by exactly its depth.
    expect(rule(".shelf-top")).toMatch(/bottom: calc\(100% - 2px\); width: 100%; height: var\(--d\);[\s\S]*transform-origin: 0 100%; transform: skewX\(-45deg\);/);
    // The side's left edge is the spine's right edge; it rises by exactly its depth, so the two meet at the corner.
    expect(rule(".shelf-side")).toMatch(/top: 0; left: calc\(100% - 2px\); width: var\(--d\); height: 100%;[\s\S]*transform-origin: 0 0; transform: skewY\(-45deg\);/);
    // Sizes come from the book, never from a height-dependent value.
    expect(rule(".shelf-top")).not.toContain("--h");
    expect(rule(".shelf-side")).not.toContain("--h");
  });

  it("pictures load only when a book opens (none in the closed shelf)", () => {
    expect(html).not.toContain("<img");
  });
});

describe("bookshelf: one shelf, no “More”", () => {
  it("all 12 books stand together, core books first in the current order; no divider on the shelf or the phone row", () => {
    const shelf = html.slice(html.indexOf('class="shelf-row"'), html.indexOf('class="shelf-plank"'));
    expect([...shelf.matchAll(/data-book="([a-z]+)"/g)].map((m) => m[1])).toEqual(BOOKS.map((b) => b.key));
    expect(BOOKS.map((b) => b.key)).toEqual(["journey", "checks", "ai", "learn", "past", "plan", "pack", "hrms", "brief", "exit", "relocation", "circle"]);
    const covers = html.slice(html.indexOf('class="shelf-carousel"'));
    expect([...covers.matchAll(/data-cover="([a-z]+)"/g)].map((m) => m[1])).toEqual(BOOKS.map((b) => b.key));
    expect(html).not.toMatch(/data-shelf-more|data-cover-more|shelf-divider|shelf-bookend|cover-divider|>More</);
    // Only books on the row, one after another: every item is a book slot.
    expect(shelf.match(/<li /g)).toHaveLength(12);
    expect(shelf.match(/<li class="shelf-slot"/g)).toHaveLength(12);
    expect(shelfCss).not.toMatch(/shelf-divider|shelf-bookend|shelf-more-label|shelf-cover-divider/);
  });
  it("evenly spaced: one gap between every pair of books", () => {
    expect(shelfCss).toMatch(/\.shelf-row \{[^}]*justify-content: center; gap: clamp\(5px, 0\.7vw, 10px\);/);
  });
});
