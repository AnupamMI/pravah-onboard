import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HR_TABS, hrTabQuery, parseHrTab, pickHrTab, tabOfSection } from "@/lib/hrTabs";

describe("HR dashboard tabs", () => {
  it("five tabs, matching the menu groups, and every section in exactly one tab", () => {
    expect(HR_TABS.map((t) => t.label)).toEqual(["Overview", "People", "Feedback", "AI", "Tools"]);
    const ids = HR_TABS.flatMap((t) => t.sections.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["phase-wise-completion", "pending-and-overdue", "department-trends", "early-exits"]) expect(tabOfSection(id)).toBe("overview");
    for (const id of ["evidence-and-knowledge-checks", "waiting-for-your-confirmation", "add-joiner", "journey-templates", "onboarding-pods", "exit-letters", "pre-joining-documents", "missing-acknowledgements"]) expect(tabOfSection(id)).toBe("people");
    for (const id of ["feedback-and-survey-insights", "anonymous-questions", "question-insights", "content-gaps", "joiner-circle"]) expect(tabOfSection(id)).toBe("feedback");
    for (const id of ["agents", "approvals", "ai-summary-and-interventions", "ai-control-room", "activity"]) expect(tabOfSection(id)).toBe("ai");
    expect(tabOfSection("time-slider")).toBe("tools");
  });
  it("?tab= wins; an old #section link opens that section's tab; anything else is Overview", () => {
    expect(pickHrTab("people", "#approvals")).toBe("people");
    expect(pickHrTab(null, "#approvals")).toBe("ai");
    expect(pickHrTab(null, "#anonymous-questions")).toBe("feedback");
    expect(pickHrTab("nope", "")).toBe("overview");
    expect(pickHrTab(null, "#unknown")).toBe("overview");
    expect(parseHrTab("tools")).toBe("tools");
    expect(parseHrTab(undefined)).toBeNull();
  });
  it("the tab link keeps the other parameters (?as=, ?health=) and is always explicit", () => {
    expect(hrTabQuery(new URLSearchParams("as=emp_meera&health=needs-help"), "overview")).toBe("?as=emp_meera&health=needs-help&tab=overview");
    expect(hrTabQuery(new URLSearchParams("as=emp_meera&tab=ai"), "people")).toBe("?as=emp_meera&tab=people");
  });
  it("every listed section title is rendered by the HR page or one of its tab modules", () => {
    const src = ["src/components/HrDashboard.tsx", ...["PeopleTab", "FeedbackTab", "AiTab", "ToolsTab"].map((f) => `src/components/hr/${f}.tsx`)].map((f) => readFileSync(f, "utf8")).join("\n");
    // Sections rendered by shared components (title lives in that component) are imported by a tab module.
    const owners: Record<string, string> = { "Waiting for your confirmation": "VerifyQueue", "Evidence & knowledge checks": "EvidenceOverview", "Add new joiner": "AddJoiner", "Journey templates": "JourneyTemplates", "Leaving or not joining": "ExitDesk", "Exit letters": "ExitLetters", "Arrival support": "ArrivalPatterns", "Pre-joining documents": "PrejoinDocsDesk", "Missing acknowledgements": "MissingAcks", "Onboarding pods": "HrPods", "Anonymous questions": "HrAnonQuestions", "Question insights": "HrAnonQuestions", "Content gaps": "ContentGaps", "Joiner Circle": "CircleModeration", "What your AI team found": "AgentBoard", "Approval queue": "ApprovalQueue", Activity: "ActivityPanel", "Early exits (first 90 days)": "EarlyExits", Meetings: "MeetingsSection" };
    for (const t of HR_TABS) for (const s of t.sections) expect(src.includes(`title="${s.title}"`) || src.includes(`<${owners[s.title]} `), s.title).toBe(true);
  });
  it("the rail no longer has a bottom link (the top nav has AI Control Room); phones get it as the first chip", () => {
    const nav = readFileSync("src/components/PageNav.tsx", "utf8");
    const rail = nav.slice(nav.indexOf('<nav aria-label="On this page"'), nav.indexOf("{/* Below 1280px"));
    expect(rail).not.toContain("links.map");
    expect(nav).toMatch(/<li key=\{l\.href\} className="relative shrink-0 snap-start md:hidden">/);
  });
  it("top nav: AI Control Room is HR-only, after HR, with its state in the accessible name; header and page share one container", () => {
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    expect(shell).toMatch(/n\.href === "\/hr" && \(me \? me\.role === "hr" : pathname\.startsWith\("\/hr"\)\) && <AiRoomLink/);
    expect(shell).toMatch(/aria-label=\{status \? `AI Control Room, \$\{status\}` : undefined\}/);
    expect(shell.match(/\$\{CONTAINER\}/g)?.length).toBeGreaterThanOrEqual(2); // header + footer
    expect(shell).toMatch(/max-w-7xl xl:max-w-\[1480px\]/);
  });
});
