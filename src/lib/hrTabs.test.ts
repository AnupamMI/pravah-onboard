import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HR_DEFAULT_SECTION, HR_TABS, hrSectionQuery, hrSectionTitle, isLegacyHrUrl, moveFocus, nextOpenGroup, parseHrSection, parseHrTab, pickHrSection, tabOfSection } from "@/lib/hrTabs";

describe("HR navigation (sidebar groups → one section at a time)", () => {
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
  it("?section= wins; then an old #section link; then an old ?tab= (its first section); otherwise Overview › Overview", () => {
    expect(pickHrSection("meetings", "ai", "#approvals")).toBe("meetings");
    expect(pickHrSection(null, null, "#approvals")).toBe("approvals");
    expect(pickHrSection(null, "people", "#add-joiner")).toBe("add-joiner"); // the landing page's old links
    expect(pickHrSection(null, "ai", "")).toBe("agents");
    expect(pickHrSection(null, "people", "")).toBe("waiting-for-your-confirmation");
    expect(pickHrSection(null, "feedback", "")).toBe("feedback-and-survey-insights");
    expect(pickHrSection(null, "tools", "")).toBe("time-slider");
    expect(pickHrSection(null, "overview", "")).toBe(HR_DEFAULT_SECTION);
    expect(pickHrSection(null, null, "")).toBe("organisation-overview");
    expect(pickHrSection("nope", "nope", "#unknown")).toBe("organisation-overview");
    expect(pickHrSection(null, null, "#anonymous-questions")).toBe("anonymous-questions");
    expect(parseHrSection("time-slider")).toBe("time-slider");
    expect(parseHrSection(undefined)).toBeNull();
    expect(parseHrTab("tools")).toBe("tools");
  });
  it("old URLs are recognised (and rewritten once); new ones are left alone", () => {
    expect(isLegacyHrUrl(new URLSearchParams("as=emp_meera&tab=people"), "")).toBe(true);
    expect(isLegacyHrUrl(new URLSearchParams("as=emp_meera"), "#approvals")).toBe(true);
    expect(isLegacyHrUrl(new URLSearchParams("as=emp_meera&section=meetings"), "")).toBe(false);
    expect(isLegacyHrUrl(new URLSearchParams("as=emp_meera"), "")).toBe(false);
    expect(isLegacyHrUrl(new URLSearchParams("as=emp_meera"), "#not-a-section")).toBe(false);
  });
  it("the section link keeps the other parameters (?as=, ?health=, ?type=) and drops the old ?tab=", () => {
    expect(hrSectionQuery(new URLSearchParams("as=emp_meera&health=needs-help"), "risks-and-onboarding-health")).toBe("?as=emp_meera&health=needs-help&section=risks-and-onboarding-health");
    expect(hrSectionQuery(new URLSearchParams("as=emp_meera&tab=ai&section=agents"), "meetings")).toBe("?as=emp_meera&section=meetings");
    expect(hrSectionTitle("meetings")).toBe("Meetings");
  });
  it("accordion: one group open; a heading opens its group; closing the open one falls back to the active group", () => {
    expect(nextOpenGroup("overview", "people", "overview")).toBe("people");
    expect(nextOpenGroup("people", "people", "overview")).toBe("overview");
    expect(nextOpenGroup("overview", "overview", "overview")).toBe("overview"); // the active group stays open
    expect(nextOpenGroup("ai", "feedback", "overview")).toBe("feedback");
  });
  it("arrow keys move through the items and wrap; Home/End jump; other keys do nothing", () => {
    expect(moveFocus(0, "ArrowDown", 5)).toBe(1);
    expect(moveFocus(4, "ArrowDown", 5)).toBe(0);
    expect(moveFocus(0, "ArrowUp", 5)).toBe(4);
    expect(moveFocus(3, "Home", 5)).toBe(0);
    expect(moveFocus(1, "End", 5)).toBe(4);
    expect(moveFocus(1, "Enter", 5)).toBeNull();
    expect(moveFocus(0, "ArrowDown", 0)).toBeNull();
  });
  it("the sidebar: aria-expanded headings, aria-current sub-items, badges, a 'Sections' drawer, and links that use ?section=", () => {
    const nav = readFileSync("src/components/SectionSidebar.tsx", "utf8");
    expect(nav).toContain("aria-expanded={isOpen}");
    expect(nav).toContain("aria-controls={panelId}");
    expect(nav).toContain('aria-current={on ? "page" : undefined}');
    expect(nav).toContain("<Collapse open={isOpen}>"); // the existing height animation (instant with reduced motion)
    expect(nav).toMatch(/sectionQuery\(new URLSearchParams\(params\.toString\(\)\), s\.id\)/);
    expect(nav).toContain("out.approvals = queueFor(snap, me).length");
    expect(nav).toContain('out["waiting-for-your-confirmation"]');
    expect(nav).toMatch(/<span className="shrink-0">Sections<\/span>/);
    expect(nav).toContain('role="dialog"');
    expect(nav).toContain('aria-modal="true"');
    expect(nav).toContain("motion-reduce:transition-none");
    // The dashboard shows one section and has no tab row any more.
    const hr = readFileSync("src/components/HrDashboard.tsx", "utf8");
    expect(hr).not.toContain("HrTabBar");
    expect(hr).toContain("<OneSection cfg={HR_NAV} section={section}>");
    expect(nav).toContain("data-one={section} data-shown-section={section}");
    expect(hr).toContain("whenIdle(() => Object.values(TAB_IMPORTS)"); // idle prefetch of the groups stays
  });
  it("every deep link into HR uses ?section= (landing tiles, approvals badge, Control Room, empty state)", () => {
    const files = ["src/lib/landingCopy.ts", "src/components/QueueBadge.tsx", "src/components/controlRoom/ControlRoom.tsx", "src/lib/controlRoom.ts", "src/components/HrDashboard.tsx", "src/components/PageNav.tsx"];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\/hr\?[^"'`\s]*(tab=|#)/);
      expect(src, f).not.toMatch(/data-hr-tabs/);
    }
    const landing = readFileSync("src/lib/landingCopy.ts", "utf8");
    for (const id of ["approvals", "add-joiner", "agents", "exit-letters"]) expect(landing).toContain(`section=${id}"`);
    // The guided tour opens each HR step's section first.
    const tour = readFileSync("src/components/PageNav.tsx", "utf8");
    expect(tour).toMatch(/cur\.nav && shown && shown !== item/);
    expect(tour).toContain("resolveSection(nav, cur.target) ?? cur.target");
    for (const id of ["risks-and-onboarding-health", "approvals", "anonymous-questions", "time-slider"]) expect(tour).toContain(`{ target: "${id}", nav: true,`);
  });
  it("every listed section title is rendered by the HR page or one of its tab modules", () => {
    const src = ["src/components/HrDashboard.tsx", ...["PeopleTab", "FeedbackTab", "AiTab", "ToolsTab"].map((f) => `src/components/hr/${f}.tsx`)].map((f) => readFileSync(f, "utf8")).join("\n");
    // Sections rendered by shared components (title lives in that component) are imported by a tab module.
    const owners: Record<string, string> = { "Waiting for your confirmation": "VerifyQueue", "Evidence & knowledge checks": "EvidenceOverview", "Add new joiner": "AddJoiner", "Journey templates": "JourneyTemplates", "Leaving or not joining": "ExitDesk", "Exit letters": "ExitLetters", "Arrival support": "ArrivalPatterns", "Pre-joining documents": "PrejoinDocsDesk", "Missing acknowledgements": "MissingAcks", "Onboarding pods": "HrPods", "Anonymous questions": "HrAnonQuestions", "Question insights": "HrAnonQuestions", "Content gaps": "ContentGaps", "Joiner Circle": "CircleModeration", "What your AI team found": "AgentBoard", "Approval queue": "ApprovalQueue", Activity: "ActivityPanel", "Early exits (first 90 days)": "EarlyExits", Meetings: "MeetingsSection", "Skip-level conversations": "SkipLevelSection", "CEO cohort questions": "CohortThemes", Integrations: "Integrations", "Business overview": "BusinessOverview" };
    for (const t of HR_TABS) for (const s of t.sections) expect(src.includes(`title="${s.title}"`) || src.includes(`<${owners[s.title]} `), s.title).toBe(true);
  });
  it("the AI Control Room is in HR's sidebar only (AI › AI Control Room), not the top nav or a second drawer link", () => {
    expect(HR_TABS.find((t) => t.id === "ai")!.sections.map((x) => x.id)).toContain("ai-control-room");
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    const topNav = shell.slice(shell.indexOf("NAV.map"), shell.indexOf("</nav>", shell.indexOf("NAV.map")));
    expect(topNav).not.toMatch(/AI Control Room|AiRoomLink|\/hr\/ai/);
    expect(shell).not.toContain("AiRoomLink");
    expect(shell).toMatch(/const NAV = \[\s*\{ href: "\/joiner", label: "New Joiner" \},\s*\{ href: "\/manager", label: "Manager" \},\s*\{ href: "\/hr", label: "HR" \},\s*\{ href: "\/demo", label: "Live demo" \},\s*\];/);
    // On /hr/ai, "HR" is the current top-nav item.
    expect(shell).toContain("const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);");
    expect(readFileSync("src/components/SectionSidebar.tsx", "utf8")).not.toContain("phoneLink");
  });
  it("the status dot moved to the sidebar entry: running or urgent, in its accessible name, and on the closed AI group", () => {
    const hrNav = readFileSync("src/components/HrNav.tsx", "utf8");
    expect(hrNav).toContain('marks={ai ? { "ai-control-room": ai } : undefined}');
    expect(hrNav).toContain('return { state: "running", label: "agents running" };');
    expect(hrNav).toContain('{ state: "urgent", label: `${urgent} urgent` }');
    expect(hrNav).toContain('if (me?.role !== "hr") return null;');
    const nav = readFileSync("src/components/SectionSidebar.tsx", "utf8");
    expect(nav).toContain("{marks[s.id] && <StatusDot mark={marks[s.id]!} />}");
    expect(nav).toContain("const groupMark = isOpen ? undefined : g.sections.map((x) => marks[x.id]).find(Boolean);");
    expect(nav).toMatch(/<span className="sr-only">, \{mark\.label\}<\/span>/);
  });
  it("header and page share one container", () => {
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    expect(shell.match(/\$\{CONTAINER\}/g)?.length).toBeGreaterThanOrEqual(2); // header + footer
    expect(shell).toMatch(/max-w-7xl xl:max-w-\[1480px\]/);
  });
});
