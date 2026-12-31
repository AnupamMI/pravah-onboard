import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUDDY_NAV, BUDDY_SECTIONS, MANAGER_DEFAULT_SECTION, MANAGER_NAV, managerNavFor } from "@/lib/managerNav";
import { isLegacyUrl, pickSection, sectionIds, sectionLabel } from "@/lib/sectionNav";

const outline = (groups: typeof MANAGER_NAV.groups) => groups.map((g) => [g.label, g.sections.map(sectionLabel)]);

describe("manager page navigation (sidebar groups → one section at a time)", () => {
  it("four groups with their sub-items, in order", () => {
    expect(outline(MANAGER_NAV.groups)).toEqual([
      ["Overview", ["What your AI team found", "Needs attention", "Overdue trend"]],
      ["Approvals", ["Approval queue", "To confirm"]],
      ["My joiners", ["My joiners", "Pending & overdue", "Responsibilities", "Leaving", "Skip-level"]],
      ["Meetings & feedback", ["Meetings", "Recent feedback", "Activity"]],
    ]);
    const ids = sectionIds(MANAGER_NAV.groups);
    expect(new Set(ids).size).toBe(ids.length);
    expect(MANAGER_NAV.defaultSection).toBe("agents");
    expect(managerNavFor("manager")).toBe(MANAGER_NAV);
  });

  it("buddy mode: only the sections a buddy's page has, and no empty groups", () => {
    expect(outline(BUDDY_NAV.groups)).toEqual([
      ["Approvals", ["To confirm"]],
      ["My joiners", ["Your items"]],
      ["Meetings & feedback", ["Meetings", "Activity"]],
    ]);
    expect(sectionIds(BUDDY_NAV.groups).sort()).toEqual([...BUDDY_SECTIONS].sort());
    expect(BUDDY_NAV.defaultSection).toBe("waiting-for-your-confirmation");
    expect(managerNavFor("buddy")).toBe(BUDDY_NAV);
  });

  it("?section= wins; old #section links map to their section; anything else is the default", () => {
    expect(pickSection(MANAGER_NAV, null, null, "")).toBe(MANAGER_DEFAULT_SECTION);
    expect(pickSection(MANAGER_NAV, "meetings", null, "#approvals")).toBe("meetings");
    expect(pickSection(MANAGER_NAV, null, null, "#approvals")).toBe("approvals"); // the landing page's old link
    expect(pickSection(MANAGER_NAV, null, null, "#who-needs-attention")).toBe("who-needs-attention");
    expect(pickSection(MANAGER_NAV, null, null, "#your-items")).toBe("agents"); // buddy-only section
    expect(pickSection(MANAGER_NAV, "nope", null, "#nope")).toBe("agents");
    // A buddy following a manager-only link lands on their own first section.
    expect(pickSection(BUDDY_NAV, "approvals", null, "")).toBe("waiting-for-your-confirmation");
    expect(pickSection(BUDDY_NAV, null, null, "#meetings")).toBe("meetings");
    expect(isLegacyUrl(MANAGER_NAV.groups, new URLSearchParams("as=emp_ananya"), "#approvals")).toBe(true);
    expect(isLegacyUrl(MANAGER_NAV.groups, new URLSearchParams("as=emp_ananya&section=approvals"), "#approvals")).toBe(false);
  });

  it("every listed section is rendered by the manager or buddy view (title = heading, id = its slug)", () => {
    const src = ["ManagerDashboard", "BuddyView"].map((f) => readFileSync(`src/components/${f}.tsx`, "utf8")).join("\n");
    // Sections rendered by shared components (their titles live in that component).
    const owners: Record<string, string> = { "What your AI team found": "AgentBoard", "Approval queue": "ApprovalQueue", "Waiting for your confirmation": "VerifyQueue", "Leaving or not joining": "ExitDesk", Meetings: "MeetingsSection", Activity: "ActivityPanel", "Skip-level conversations": "SkipLevelSection" };
    for (const g of [...MANAGER_NAV.groups, ...BUDDY_NAV.groups]) for (const s of g.sections) expect(src.includes(`title="${s.title}"`) || src.includes(`<${owners[s.title]} `), s.title).toBe(true);
  });

  it("both views show one section via the shared sidebar; the headline numbers go with the default section", () => {
    const mgr = readFileSync("src/components/ManagerDashboard.tsx", "utf8");
    expect(mgr).toContain("<OneSection cfg={MANAGER_NAV} section={section}>");
    expect(mgr).toContain("data-with={MANAGER_DEFAULT_SECTION}");
    // The feedback modal sits outside the one-section area, so it is never hidden with the other sections.
    expect(mgr.indexOf("{feedbackFor && (")).toBeGreaterThan(mgr.indexOf("</OneSection>"));
    expect(readFileSync("src/components/BuddyView.tsx", "utf8")).toContain("<OneSection cfg={BUDDY_NAV} section={section}>");
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    expect(shell).toContain('pathname === "/manager" ? "manager" : pathname === "/joiner" ? "joiner" : null');
    // Until the page knows whether it's a manager or a buddy, the sidebar column and the "Sections" bar hold their place.
    expect(readFileSync("src/components/HrNav.tsx", "utf8")).toContain("if (!me) return <SectionSidebarPlaceholder compact={compact} />;");
  });

  it("the closed drawer leaves nothing at the screen's left edge (border + 4px hard shadow moved off too)", () => {
    const nav = readFileSync("src/components/SectionSidebar.tsx", "utf8");
    expect(nav).toContain('${open ? "translate-x-0" : "-translate-x-[calc(100%+8px)]"}');
    expect(nav).not.toContain('"-translate-x-full"');
  });

  it("deep links into the manager page use ?section= (landing hotspot and tile, approvals badge)", () => {
    for (const f of ["src/app/page.tsx", "src/lib/landingCopy.ts", "src/components/QueueBadge.tsx"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/\/manager\?[^"'`\s]*#/);
    }
    expect(readFileSync("src/app/page.tsx", "utf8")).toContain('"/manager?as=emp_ananya&section=approvals"');
    expect(readFileSync("src/lib/landingCopy.ts", "utf8")).toContain('"/manager?as=emp_ananya&type=plan-change&section=approvals"');
    expect(readFileSync("src/components/QueueBadge.tsx", "utf8")).toContain('`/${me.role === "hr" ? "hr" : "manager"}?as=${me.id}&section=approvals`');
  });

  it("the guided tour opens each manager step's section; buddies skip the steps their page doesn't have", () => {
    const tour = readFileSync("src/components/PageNav.tsx", "utf8");
    for (const id of ["who-needs-attention", "approvals", "my-responsibilities", "waiting-for-your-confirmation"]) expect(tour).toContain(`{ target: "${id}", nav: true,`);
    expect(tour).toContain('role === "buddy" ? BUDDY_NAV');
    expect(tour).toContain("!!resolveSection(nav, s.target)");
    // Of the manager tour, a buddy keeps only "Confirm what happened".
    expect(["who-needs-attention", "approvals", "my-responsibilities", "waiting-for-your-confirmation"].filter((id) => sectionIds(BUDDY_NAV.groups).includes(id))).toEqual(["waiting-for-your-confirmation"]);
  });
});
