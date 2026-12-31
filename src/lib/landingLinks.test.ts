// Every link on the landing page lands on something real, and every number it shows comes from one constant.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EVAL_RESULT, evalPercent } from "@/lib/assistant/evalResult";
import { HR_TABS } from "@/lib/hrTabs";
import { AGENT_COPY, INSIDE, SCENARIOS, TEAM_SUB, trustEval } from "@/lib/landingCopy";
import { MANAGER_NAV } from "@/lib/managerNav";

const slug = (t: string) => t.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));
const components = files("src/components").map((f) => readFileSync(f, "utf8")).join("\n");
// Anchors a page can scroll to: a Section's title (its id is slug(title)), or an explicit id / tour target.
const anchors = new Set([
  ...[...components.matchAll(/title=["{]`?"?([^"`}]+)["`}]/g)].map((m) => slug(m[1])),
  ...[...components.matchAll(/\b(?:id|target)[=:] ?"([a-z0-9-]+)"/g)].map((m) => m[1]),
]);
const hrSections = new Set(HR_TABS.flatMap((t) => t.sections.map((s) => s.id)));
const managerSections = new Set(MANAGER_NAV.groups.flatMap((g) => g.sections.map((s) => s.id)));

describe("landing links", () => {
  const links = [...INSIDE.map((t) => t.href), ...SCENARIOS.map((x) => x.href)];
  it.each(links)("%s goes to a real page and section", (href) => {
    const u = new URL(href, "http://x");
    expect(["/joiner", "/manager", "/hr", "/hr/ai"]).toContain(u.pathname);
    expect(u.searchParams.get("as")).toMatch(/^emp_[a-z]+$/);
    const section = u.searchParams.get("section");
    if (section) expect((u.pathname === "/hr" ? hrSections : managerSections).has(section), section).toBe(true);
    if (u.hash) expect(anchors.has(u.hash.slice(1)), u.hash).toBe(true);
  });
  it("the HRMS scenario and tile open HR › Integrations; the learning tile the AI Control Room's panel", () => {
    expect(SCENARIOS.at(-1)!.href).toBe("/hr?as=emp_meera&section=integrations");
    expect(INSIDE.find((t) => t.key === "hrms")!.href).toBe("/hr?as=emp_meera&section=integrations");
    expect(INSIDE.find((t) => t.key === "learn")!.href).toBe(`/hr/ai?as=emp_meera#${slug("How the agents learn")}`);
  });
});

describe("landing numbers come from one place", () => {
  const page = readFileSync("src/app/page.tsx", "utf8");
  it("the assistant eval figure is the measured run recorded in docs/TESTING.md", () => {
    expect(evalPercent()).toBe(96);
    expect(readFileSync("docs/TESTING.md", "utf8")).toContain(`| **All** | **${EVAL_RESULT.passed} / ${EVAL_RESULT.total} (${evalPercent()}%)**, measured on ${EVAL_RESULT.measuredOn} |`);
    expect(trustEval(EVAL_RESULT)).toBe("Assistant eval: 96% (55 of 57)");
    expect(page).toContain("trustEval(EVAL_RESULT)");
  });
  it("six agents: the Coordinator plus the five on the diagram", () => {
    expect(Object.keys(AGENT_COPY)).toHaveLength(5);
    expect(TEAM_SUB.startsWith("Six helpers")).toBe(true);
  });
  it("the walkthrough video is set; no other bare number is typed into the page's copy", () => {
    expect(page).toMatch(/const VIDEO_URL = "https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view/);
    // Numbers in the page's visible text come from constants (TEST_COUNT, EVAL_RESULT) or the copy file.
    expect(page).not.toMatch(/>\s*[^<{]*\b\d{2,}\b[^<{]*</);
  });
  it("the AI team tile mentions Autopilot for low-risk steps", () => {
    expect(INSIDE.find((t) => t.key === "ai")!.body).toBe("Low-risk on Autopilot; others need approval.");
  });
});
