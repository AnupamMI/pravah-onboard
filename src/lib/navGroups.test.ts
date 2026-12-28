import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { groupItems, HR_NAV_GROUPS } from "@/lib/navGroups";

// The HR page's menu labels today (short labels of its sections, in page order).
const HR_LABELS = ["What your AI team found", "Approval queue", "Overview", "Risks & health", "By phase", "Pending & overdue", "Departments", "Survey insights", "AI summary", "Questions", "Question insights", "Content gaps", "To confirm", "Evidence", "Add joiner", "Templates", "Pods", "Time slider", "AI Control Room", "Activity"];
const items = HR_LABELS.map((label, i) => ({ id: `s${i}`, label }));

describe("HR 'On this page' groups", () => {
  it("puts every HR section under exactly one heading, in the agreed groups — nothing lands in 'More'", () => {
    const g = groupItems(items, HR_NAV_GROUPS);
    expect(g.map((x) => x.label)).toEqual(["Overview", "People", "Feedback", "AI", "Tools"]);
    expect(g.flatMap((x) => x.items).length).toBe(items.length);
    const of = (label: string) => g.find((x) => x.items.some((i) => i.label === label))!.label;
    for (const l of ["By phase", "Pending & overdue", "Departments"]) expect(of(l)).toBe("Overview");
    for (const l of ["Evidence", "To confirm", "Add joiner", "Templates", "Pods"]) expect(of(l)).toBe("People");
    for (const l of ["Survey insights", "Questions", "Question insights", "Content gaps"]) expect(of(l)).toBe("Feedback");
    for (const l of ["AI summary", "AI Control Room", "Activity"]) expect(of(l)).toBe("AI");
    expect(of("Time slider")).toBe("Tools");
  });
  it("an unknown section is kept under 'More', never dropped", () => {
    const g = groupItems([...items, { id: "x", label: "Something new" }], HR_NAV_GROUPS);
    expect(g.at(-1)).toMatchObject({ label: "More", items: [{ label: "Something new" }] });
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
