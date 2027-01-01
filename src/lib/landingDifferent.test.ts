// Landing page › "What makes Pravah different": learning first, two cards, the loop. Its copy is the one exception to
// the landing page's 6-word descriptions — each card at most 30 words — and its numbers come from the learning data.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIFF_CARDS, DIFF_TITLE, FLOW, FLOW_LABEL, INSIDE, learnStats, LEARNS } from "@/lib/landingCopy";
import { landingStats } from "@/lib/server/landingStats";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";

const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const page = readFileSync("src/app/page.tsx", "utf8");
const ui = readFileSync("src/components/Different.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");
const copy = readFileSync("src/lib/landingCopy.ts", "utf8");

describe("what makes Pravah different: copy", () => {
  it("uses the agreed words", () => {
    expect(DIFF_TITLE).toBe("What makes Pravah different");
    expect(LEARNS.title).toBe("Pravah learns");
    expect(LEARNS.body).toBe("Every result is a +1 or −1, so Pravah learns which nudges work, starting from joiners who onboarded well.");
    expect(LEARNS.powers.map((p) => p.label)).toEqual(["Mentors for role shadowing", "Recommendations", "Go-live readiness", "Agent choices"]);
    expect(LEARNS.note).toBe("Demo history is synthetic (allowed by the brief); real outcomes update it live.");
    expect(LEARNS.link.label).toBe("See how the agents learn →");
    expect(DIFF_CARDS.map((c) => [c.title, c.body])).toEqual([
      ["A tick isn't proof", "Tasks count only with evidence: a check, scenarios, a sign-off."],
      ["Spots problems early, a person approves", "Agents spot slips and draft the fix; Autopilot for low-risk steps."],
    ]);
    expect(FLOW.map((f) => f.title)).toEqual(["Rules calculate", "AI explains and proposes", "A person approves", "Pravah learns from the result"]);
  });
  it("its own length limit: each card at most 30 words; titles, steps and chips stay short", () => {
    for (const c of [LEARNS, ...DIFF_CARDS]) expect(words(`${c.title} ${c.body}`), c.title).toBeLessThanOrEqual(30);
    for (const t of [DIFF_TITLE, FLOW_LABEL,  ...FLOW.map((f) => f.title), ...DIFF_CARDS.map((c) => c.link.label)]) expect(words(t), t).toBeLessThanOrEqual(12);
    expect(words(LEARNS.note)).toBeLessThanOrEqual(15);
    for (const p of LEARNS.powers) expect(words(p.label), p.label).toBeLessThanOrEqual(4);
    // Compact: the learning card says it in one line; each small card's line fits one line (≤ 12 words).
    expect(words(LEARNS.body)).toBeLessThanOrEqual(20);
    for (const c of DIFF_CARDS) expect(words(c.body), c.title).toBeLessThanOrEqual(12);
  });
  it("the old “Three ideas” and “How it works” sections are gone, with no copy left over", () => {
    for (const gone of ["Three ideas", "How it works", "Every score explains itself", "AI proposes, a person decides", "IDEAS", "STEPS", "HOW_TITLE"]) {
      expect(page, gone).not.toContain(gone);
      expect(copy, gone).not.toContain(gone);
    }
    expect(page).not.toMatch(/ideas-title|how-title|data-ideas/);
    // Each idea is said once on the page.
    expect(copy.split("A tick isn't proof").length - 1).toBe(1);
  });
  it("the learning books sit in the bookshelf's core group", () => {
    for (const key of ["learn", "past"]) expect(INSIDE.find((t) => t.key === key)!.group, key).toBe("core");
  });
  it("every link deep-links to where the thing lives", () => {
    const hrefs = Object.fromEntries(LEARNS.powers.map((p) => [p.key, p.href]));
    expect(hrefs.choices).toBe("/hr/ai?as=emp_meera#how-the-agents-learn");
    expect(LEARNS.link.href).toBe("/hr/ai?as=emp_meera#how-the-agents-learn");
    expect(hrefs.recs).toBe("/joiner?as=emp_sneha#recommended-for-you");
    expect(hrefs.mentors).toMatch(/^\/manager\?as=emp_[a-z]+&section=my-joiners$/);
    expect(hrefs.golive).toMatch(/^\/manager\?as=emp_[a-z]+&section=my-joiners$/);
    expect(DIFF_CARDS[0].link.href).toBe("/joiner?as=emp_sneha#documents-and-learning");
    expect(DIFF_CARDS[1].link.href).toBe("/manager?as=emp_ananya&section=approvals");
  });
});

describe("what makes Pravah different: live numbers", () => {
  it("come from the learning data: the at-risk favourite, the earlier cohort, the small-sample guard", async () => {
    const s = await landingStats(memoryStore(freshMemory()));
    expect(s).toEqual({ strategy: { label: "buddy check-in", rate: 78, n: 18 }, pastJoiners: 60, minCases: 10 });
    // Short pill labels; the rate keeps its case count, and the longer meaning is the pill's title.
    expect(learnStats(s).map((x) => `${x.value} ${x.caption}`)).toEqual(["78% buddy check-in works (18 cases)", "60 past joiners", "10+ cases before acting"]);
    expect(learnStats(s).map((x) => x.title)).toEqual([
      "Buddy check-in works for 78% of at-risk joiners (18 cases)",
      "60 past joiners to learn from",
      "10+ cases before anything is acted on: small samples never are",
    ]);
    for (const x of learnStats(s)) expect(words(`${x.value} ${x.caption}`), x.key).toBeLessThanOrEqual(6);
  });
  it("move with live results: a +1 for the favourite counts", async () => {
    const mem = freshMemory();
    const store = memoryStore(mem);
    await store.insert("reward_events", [{ id: "rw_t", kind: "reward", decision: "at_risk", arm: "buddy_checkin", reward: 1, joiner_id: "emp_sneha", on_date: "2026-12-23", reason: "test" }] as never);
    const s = await landingStats(store);
    expect(s.strategy).toEqual({ label: "buddy check-in", rate: 79, n: 19 });
  });
  it("never break the page: if the events can't be read, the history alone", async () => {
    const broken = { ...memoryStore(freshMemory()), all: async () => { throw new Error("down"); } } as unknown as Store;
    expect((await landingStats(broken)).strategy).toEqual({ label: "buddy check-in", rate: 78, n: 18 });
  });
  it("the page reads them on the server, refreshed every 5 minutes, and types no number itself", () => {
    expect(page).toContain("const stats = await landingStats();");
    expect(page).toMatch(/export const revalidate = 300;/);
    expect(ui).not.toMatch(/>\s*[^<{]*\b\d{2,}\b[^<{]*</);
  });
});

describe("what makes Pravah different: layout", () => {
  it("a bento: the learning card first (also on phones), the two cards in the same grid, then the loop (one row from lg)", () => {
    const bento = ui.indexOf("data-diff-bento");
    const hero = ui.indexOf("data-diff-hero");
    const cards = ui.indexOf("data-diff-card");
    const flow = ui.indexOf("data-flow>");
    expect(bento).toBeGreaterThan(0);
    expect(bento).toBeLessThan(hero);
    expect(hero).toBeLessThan(cards);
    expect(cards).toBeLessThan(flow);
    // Phones one column; tablet: the learning card full width, the two side by side; desktop: 60/40, the learning
    // card spanning both rows with the two stacked beside it (stretched to its height by the grid).
    expect(css).toMatch(/\.diff-bento \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/);
    expect(css).toMatch(/@media \(min-width: 768px\) \{\s*\.diff-bento \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\s*\}\s*\.diff-hero \{\s*grid-column: 1 \/ -1;/);
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.diff-bento \{\s*grid-template-columns: minmax\(0, 3fr\) minmax\(0, 2fr\);\s*\}\s*\.diff-hero \{\s*grid-column: 1;\s*grid-row: 1 \/ span 2;/);
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.flow-wrap \{[^}]*\}\s*\.flow \{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  });
  it("the numbers are small pills in one row, not boxes; the note and the link share the card's last line", () => {
    expect(ui).toMatch(/<ul className="mt-4 flex flex-wrap gap-2" aria-label="From the learning data" data-learn-stats>/);
    expect(ui).toContain('className="diff-pill" title={s.title}');
    expect(css).toMatch(/\.diff-pill \{[^}]*border-radius: 999px;/);
    expect(css).not.toContain(".diff-stat");
    expect(ui).toMatch(/<div className="mt-auto flex flex-wrap items-center justify-between[^"]*">\s*<p[^>]*data-learn-note>/);
  });
  it("one picture only, decorative, top right inside the card, sized so nothing shifts", () => {
    expect(ui.match(/<Image /g)).toHaveLength(1);
    expect(ui).toMatch(/src="\/landing\/agents-learn\.webp" alt="" width=\{400\} height=\{400\}/);
    expect(ui).not.toContain("past-cohort.webp");
    expect(css).toMatch(/\.diff-art-img \{[^}]*width: 72px;[^}]*height: 72px;/);
    expect(css).toMatch(/\.diff-art-img \{\s*width: 96px;\s*height: 96px;/);
  });
  it("the loop goes back to the start; one named list for screen readers, the arrows hidden", () => {
    expect(ui).toContain("and back to the start");
    expect(ui).toMatch(/className="flow-return" aria-hidden/);
    expect(ui).toMatch(/className="flow-arrow" aria-hidden/);
  });
  it("the dot moves by transform only, round the loop in turn; still with reduced motion", () => {
    for (const k of ["flow-down", "flow-up", "flow-across", "flow-back"]) {
      const body = css.match(new RegExp(`@keyframes ${k} \\{([\\s\\S]*?)\\n\\}`))![1];
      expect(body, k).toContain("transform:");
      expect(body, k).not.toMatch(/\b(left|top|width|height|margin):/);
    }
    expect(css).toMatch(/\.flow-seg-1 \{\s*animation-delay: -3s;/);
    expect(css).toMatch(/\.flow-seg-2 \{\s*animation-delay: -2s;/);
    expect(css).toMatch(/\.flow-seg-back \{\s*animation-delay: -1s;/);
    // Reduced motion: no animation on any track (the return one included, despite its more specific rule), no dot.
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.flow-dot-track,\s*\.flow-return \.flow-dot-track \{\s*animation: none;\s*\}\s*\.flow-dot \{\s*display: none;/);
  });
});
