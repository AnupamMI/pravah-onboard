// "On this page" groups for long dashboards. Items are the menu's short labels (src/lib/scrollspy.ts shortLabel), so a
// renamed section shows up under "More" instead of disappearing. Order within a group is the order listed here.
export type NavGroup = { label: string; items: string[] };

export const HR_NAV_GROUPS: NavGroup[] = [
  { label: "Overview", items: ["Overview", "Risks & health", "By phase", "Pending & overdue", "Departments", "Early exits"] },
  { label: "People", items: ["Evidence", "To confirm", "Add joiner", "Leaving", "Exit letters", "Pre-joining documents", "Missing acknowledgements", "Templates", "Pods"] },
  { label: "Feedback", items: ["Survey insights", "Questions", "Question insights", "Content gaps", "Joiner Circle"] },
  { label: "AI", items: ["What your AI team found", "Approval queue", "AI summary", "AI Control Room", "Activity"] },
  { label: "Tools", items: ["Time slider"] },
];

/** Sorts menu items into groups; anything not listed goes into a trailing "More" group (never dropped). */
export function groupItems<T extends { label: string }>(items: T[], groups: NavGroup[]): { label: string; items: T[] }[] {
  const used = new Set<T>();
  const out = groups.map((g) => {
    const list = g.items.flatMap((name) => items.filter((i) => i.label === name && !used.has(i) && (used.add(i), true)));
    return { label: g.label, items: list };
  });
  const rest = items.filter((i) => !used.has(i));
  if (rest.length) out.push({ label: "More", items: rest });
  return out.filter((g) => g.items.length);
}
