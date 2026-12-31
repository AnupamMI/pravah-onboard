// The joiner page's sidebar (src/lib/joinerNav.ts) and Home's next objective (src/lib/nextObjective.ts).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_TODAY } from "@/data/constants";
import { freshMemory } from "@/lib/server/store";
import { JOINER_DEFAULT_SECTION, JOINER_NAV_ALL, JOINER_SECTION_IDS, JOINER_VIEWS, joinerNav, joinerNavFlags, joinerNavFor } from "./joinerNav";
import { daysToDay90, pickNextObjective } from "./nextObjective";
import { isLegacyUrl, oneSectionCss, pickSection, resolveSection, sectionIds, sectionLabel, viewIds } from "./sectionNav";
import type { Employee, Task } from "./types";

const slug = (t: string) => t.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx$/.test(f) ? [join(dir, f)] : []));
const src = files("src/components").map((f) => readFileSync(f, "utf8")).join("\n");
const onPage = new Set([...[...src.matchAll(/title="([^"]+)"/g)].map((m) => slug(m[1])), ...[...src.matchAll(/\bid="([a-z0-9-]+)"/g)].map((m) => m[1]), "functional-business-overview"]);
const page = readFileSync("src/components/JoinerDashboard.tsx", "utf8");

// Every card the joiner page renders (by its element id).
const EVERY_CARD = [
  "next-objective", "since-last-visit", "your-first-90-days", "today", "your-first-day", "today-s-15-minutes", "this-week", "recommended-for-you", "relocation-kit",
  "learn-your-role", "functional-business-overview", "documents-and-learning", "your-90-day-journey",
  "your-people", "skip-level-note", "your-pod", "joiner-circle", "meetings", "questions-for-the-ceo",
  "weekly-pulse", "expectations", "feedback-and-surveys", "ask-hr", "ask-pravah",
  "progress-numbers", "progress-and-outcomes", "from-your-pre-joining-pack", "documents-for-joining", "pre-joining-documents", "activity",
];

const mem = freshMemory();
const sneha = (mem.employees as unknown as Employee[]).find((e) => e.id === "emp_sneha")!;
const snehaTasks = (mem.tasks as unknown as Task[]).filter((t) => t.employee_id === "emp_sneha");
const snap = { tasks: mem.tasks as unknown as Task[], today: DEMO_TODAY };

describe("joiner sidebar: groups and items", () => {
  it("five groups in the agreed order, each with its items", () => {
    expect(JOINER_NAV_ALL.groups.map((g) => [g.label, g.sections.map(sectionLabel)])).toEqual([
      ["Home", ["Your first 90 days", "Today", "Recommended for you", "Relocation kit"]],
      ["Learn", ["Learn your role", "Business overview", "Documents", "90-day journey"]],
      ["People", ["Your people", "Your pod", "Joiner Circle", "My meetings", "Questions for the CEO"]],
      ["Your voice", ["Surveys", "Ask anonymously", "Ask Pravah"]],
      ["Progress", ["Progress", "From your pre-joining", "Activity"]],
    ]);
    expect(JOINER_DEFAULT_SECTION).toBe("your-first-90-days");
  });
  it.each(EVERY_CARD)("%s is on the page and reachable from the menu", (id) => {
    expect(onPage.has(id), `no element with id ${id}`).toBe(true);
    expect(resolveSection(JOINER_NAV_ALL, id), id).toBeTruthy();
  });
  it("nothing was removed: every card the page had before is still rendered", () => {
    for (const c of ["<FirstNinetyDays", "<MyPrejoinPack", "<SinceLastVisit", "<Day1Readiness", "<ExpectationsCard", "<PulseCard", "<MetricStrip", "<TodaysLearning", "<PodCard", "<RecommendedCard", "<MyRoleLearning", "<BusinessOverview", "<CohortAsk", "<SkipLevelNote", "<MeetingsSection", "<Gantt", "<StatusDonut", "<AnonCard", "<CheckpointCards", "<Documents", "<RelocationCard", "<MyPrejoinDocs", "<JoinerCircle", "<ActivityPanel", "<DocViewer"]) expect(page, c).toContain(c);
  });
  it("Sneha (Day 31): the day-dependent items her page shows, and only those", () => {
    const flags = joinerNavFlags(snap, sneha);
    expect(flags).toEqual({ day: 31, cohortOpen: true, hasOverview: true });
    const ids = sectionIds(joinerNavFor(snap, sneha).groups);
    expect(ids).not.toContain("relocation-kit"); // after the first 28 days
    for (const id of ["recommended-for-you", "learn-your-role", "functional-business-overview", "questions-for-the-ceo", "meetings"]) expect(ids).toContain(id);
  });
  it("before Day 1: no recommendations or role learning yet; the relocation kit is there; past Day 28 it goes", () => {
    const pre = sectionIds(joinerNav({ day: -5, cohortOpen: false, hasOverview: true }).groups);
    for (const id of ["recommended-for-you", "learn-your-role", "functional-business-overview", "questions-for-the-ceo"]) expect(pre).not.toContain(id);
    expect(pre).toContain("relocation-kit");
    expect(sectionIds(joinerNav({ day: 40, cohortOpen: false, hasOverview: false }).groups)).not.toContain("relocation-kit");
  });
});

describe("joiner sidebar: deep links", () => {
  const cfg = joinerNavFor(snap, sneha);
  it("?section= opens an item; a card's own id opens the item that holds it", () => {
    expect(pickSection(cfg, "meetings", null, "")).toBe("meetings");
    expect(pickSection(cfg, "this-week", null, "")).toBe("today");
    expect(pickSection(cfg, null, null, "#this-week")).toBe("today");
    expect(pickSection(cfg, null, null, "#weekly-pulse")).toBe("feedback-and-surveys");
    expect(pickSection(cfg, null, null, "")).toBe("your-first-90-days");
    expect(pickSection(cfg, "nonsense", null, "")).toBe("your-first-90-days");
  });
  it("old links are rewritten to ?section=<item> (refresh and back/forward agree)", () => {
    expect(isLegacyUrl(cfg.groups, new URLSearchParams("as=emp_sneha"), "#documents-and-learning", cfg.views)).toBe(true);
    expect(isLegacyUrl(cfg.groups, new URLSearchParams("as=emp_sneha&section=this-week"), "", cfg.views)).toBe(true);
    expect(isLegacyUrl(cfg.groups, new URLSearchParams("as=emp_sneha&section=today"), "", cfg.views)).toBe(false);
  });
  it("the landing page's links into the joiner page still land", () => {
    const landing = readFileSync("src/lib/landingCopy.ts", "utf8") + readFileSync("src/app/page.tsx", "utf8");
    const hashes = [...landing.matchAll(/\/joiner\?as=emp_[a-z]+#([a-z0-9-]+)/g)].map((m) => m[1]);
    expect(hashes.length).toBeGreaterThan(3);
    for (const h of hashes) expect(resolveSection(JOINER_NAV_ALL, h), h).toBeTruthy();
  });
  it("the guided tour opens the view holding each joiner step", () => {
    const tour = readFileSync("src/components/PageNav.tsx", "utf8");
    for (const id of ["this-week", "your-90-day-journey", "documents-and-learning", "ask-hr"]) {
      expect(tour).toContain(`{ target: "${id}", nav: true,`);
      expect(resolveSection(JOINER_NAV_ALL, id)).toBeTruthy();
    }
    expect(tour).toContain('role === "joiner" ? JOINER_NAV_ALL');
  });
});

describe("joiner sidebar: one view at a time, mobile drawer", () => {
  it("a view shows all of its cards and hides the rest; its empty state only when none of them is there", () => {
    const css = oneSectionCss("today", JOINER_VIEWS.today);
    for (const id of viewIds(JOINER_NAV_ALL, "today")) {
      expect(css).toContain(`:not(#${id})`);
      expect(css).toContain(`:has(#${id}):not([data-section])`);
    }
    expect(css).toContain('[data-one="today"]:has(#today, #your-first-day, #today-s-15-minutes, #this-week) [data-fallback="today"]{display:none!important}');
    // HR and manager pages (no views) keep their one-section CSS.
    expect(oneSectionCss("approvals")).toContain('[data-one="approvals"] [data-section]:not(#approvals){display:none!important}');
  });
  it("the page uses the shared one-section area and sidebar; the document viewer sits outside it", () => {
    expect(page).toContain("<OneSection cfg={nav} section={section}>");
    expect(page.indexOf("<DocViewer")).toBeGreaterThan(page.indexOf("</OneSection>"));
    expect(readFileSync("src/components/AppShell.tsx", "utf8")).toContain('sideNav === "joiner" ? JoinerNav');
    for (const id of ["your-pod", "from-your-pre-joining-pack", "questions-for-the-ceo"]) expect(page).toContain(`<ViewEmpty id="${id}"`);
  });
  it("below 1280px the rail collapses into the “Sections” drawer (focus trapped, Esc closes)", () => {
    const side = readFileSync("src/components/SectionSidebar.tsx", "utf8");
    expect(side).toMatch(/sticky top-\[calc\(var\(--header-h,64px\)\+24px\)\] hidden [^"]*xl:block/);
    expect(side).toContain('${compact ? "" : "xl:hidden"}');
    expect(side).toContain('if (e.key === "Escape")');
    expect(side).toContain('aria-modal="true"');
    expect(side).toContain("motion-reduce:transition-none");
  });
});

describe("next objective", () => {
  const T = (id: string, p: Partial<Task>): Task => ({ id, employee_id: "e", title: id, status: "not_started", mandatory: false, start_date: "2026-12-01", due_date: "2026-12-30", tags: [], ...p }) as Task;
  const today = "2026-12-23";
  it("overdue first: mandatory before optional, then the longest overdue; the why says so", () => {
    const pick = pickNextObjective([T("soon", { due_date: "2026-12-24" }), T("late-opt", { due_date: "2026-12-01" }), T("late-mand", { due_date: "2026-12-20", mandatory: true })], today)!;
    expect([pick.task.id, pick.kind]).toEqual(["late-mand", "overdue"]);
    expect(pick.why).toBe("Mandatory and 3 days overdue — the most urgent of your 2 overdue tasks.");
    expect(pick.due).toBe("2026-12-20");
  });
  it("nothing overdue: what's started comes first, then the soonest due", () => {
    expect(pickNextObjective([T("a", { due_date: "2026-12-26" }), T("b", { due_date: "2026-12-28", status: "in_progress" })], today)!.task.id).toBe("b");
    const p = pickNextObjective([T("a", { due_date: "2026-12-26" }), T("c", { due_date: "2026-12-24" })], today)!;
    expect([p.task.id, p.kind, p.why]).toEqual(["c", "open", "Nothing is overdue; this is open now and due in 1 day."]);
  });
  it("skips what's done or waiting for someone else's confirmation; then the next thing that opens; null when all done", () => {
    expect(pickNextObjective([T("w", { status: "awaiting_verification", due_date: "2026-12-01" }), T("later", { start_date: "2027-01-05", due_date: "2027-01-10" })], today)!.kind).toBe("upcoming");
    expect(pickNextObjective([T("d", { status: "completed" }), T("n", { status: "not_needed" })], today)).toBeNull();
  });
  it("Sneha's next objective from the seed: her most urgent mandatory overdue task", () => {
    const pick = pickNextObjective(snehaTasks, DEMO_TODAY)!;
    expect(pick.kind).toBe("overdue");
    expect(pick.task.mandatory).toBe(true);
    expect(pick.task.title).toBe("Business Orientation");
    expect(pick.why).toMatch(/^Mandatory and \d+ days overdue — the most urgent of your \d+ overdue tasks\.$/);
    expect(daysToDay90(31)).toBe(59);
    expect(daysToDay90(120)).toBe(0);
  });
  it("Home: the card, the 4 summary chips and a button that says the action", () => {
    const card = readFileSync("src/components/NextObjective.tsx", "utf8");
    expect(card).toContain("Go to task");
    for (const c of ['label: "Progress"', 'label: "Overdue"', 'label: "Next meeting"', 'label: "Day 90"']) expect(card).toContain(c);
    expect(page.indexOf("<NextObjectiveCard")).toBeLessThan(page.indexOf("<FirstNinetyDays"));
  });
});
