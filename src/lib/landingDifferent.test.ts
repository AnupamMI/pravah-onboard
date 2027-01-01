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
    expect(LEARNS.body).toBe("Every result is a +1 or −1. Pravah learns from joiners who onboarded well and learns which nudges work, from every result.");
    expect(LEARNS.powers.map((p) => p.label)).toEqual(["Mentors for role shadowing", "Recommendations", "Go-live readiness", "Agent choices"]);
    expect(LEARNS.note).toBe("Demo history is synthetic (allowed by the brief); real outcomes update it live.");
    expect(LEARNS.link.label).toBe("See how the agents learn →");
    expect(DIFF_CARDS.map((c) => [c.title, c.body])).toEqual([
      ["A tick isn't proof", "Tasks count only with evidence: a check, scenarios, a sign-off."],
      ["Spots problems early, a person approves", "Missed a meeting? Falling behind? Agents notice, propose the fix and draft the message. One click to approve; Autopilot for low-risk steps."],
    ]);
    expect(FLOW.map((f) => f.title)).toEqual(["Rules calculate", "AI explains and proposes", "A person approves", "Pravah learns from the result"]);
  });
  it("its own length limit: each card at most 30 words; titles, steps and chips stay short", () => {
    for (const c of [LEARNS, ...DIFF_CARDS]) expect(words(`${c.title} ${c.body}`), c.title).toBeLessThanOrEqual(30);
    for (const t of [DIFF_TITLE, FLOW_LABEL,  ...FLOW.map((f) => f.title), ...DIFF_CARDS.map((c) => c.link.label)]) expect(words(t), t).toBeLessThanOrEqual(12);
    expect(words(LEARNS.note)).toBeLessThanOrEqual(15);
    for (const p of LEARNS.powers) expect(words(p.label), p.label).toBeLessThanOrEqual(4);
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
    expect(learnStats(s).map((x) => `${x.value} ${x.caption}`)).toEqual([
      "78% Buddy check-in works for at-risk joiners (18 cases)",
      "60 past joiners to learn from",
      "10+ cases before anything is acted on: small samples never are",
    ]);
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
  it("the hero card first (also on phones), then the two cards side by side from md, then the loop (one row from lg)", () => {
    const hero = ui.indexOf("data-diff-hero");
    const cards = ui.indexOf("data-diff-card");
    const flow = ui.indexOf("data-flow>");
    expect(hero).toBeGreaterThan(0);
    expect(hero).toBeLessThan(cards);
    expect(cards).toBeLessThan(flow);
    expect(ui).toContain('className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2"');
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.flow-wrap \{[^}]*\}\s*\.flow \{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  });
  it("both pictures, decorative (the card's text says it all), sized so nothing shifts", () => {
    for (const f of ["agents-learn.webp", "past-cohort.webp"]) expect(ui).toMatch(new RegExp(`src="/landing/${f.replace(".", "\\.")}" alt="" width=\\{400\\} height=\\{400\\}`));
    expect(css).toMatch(/\.diff-art-img \{[^}]*width: 140px;[^}]*height: 140px;/);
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
