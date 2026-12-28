// Scroll-spy for the "On this page" menu: which section is in the reading zone. Pure, so it's unit-tested.

export type SpySection = { id: string; top: number; bottom: number };

/** The reading line: a little below the sticky header (and the chip row on small screens). */
export function readingLine(headerBottom: number, viewportHeight: number): number {
  return headerBottom + Math.max(64, Math.round((viewportHeight - headerBottom) * 0.22));
}

/**
 * The active section, given each section's viewport rect (DOM order):
 * - at the very top of the page → the first section;
 * - at the very bottom → the last one (it may never reach the reading line);
 * - otherwise the first section that spans the reading line; in a gap between sections, the nearest one above it.
 */
export function pickActive(sections: SpySection[], line: number, atTop: boolean, atBottom: boolean): string | null {
  if (!sections.length) return null;
  if (atTop) return sections[0].id;
  if (atBottom) return sections[sections.length - 1].id;
  const spanning = sections.find((s) => s.top <= line && s.bottom > line);
  if (spanning) return spanning.id;
  let best: SpySection | null = null;
  for (const s of sections) if (s.top <= line && (!best || s.top > best.top)) best = s;
  return (best ?? sections[0]).id;
}

/** How far through the page (0–1). */
export function scrollProgress(scrollY: number, scrollHeight: number, viewportHeight: number): number {
  const max = scrollHeight - viewportHeight;
  return max <= 0 ? 1 : Math.min(1, Math.max(0, scrollY / max));
}

/** Short single-line menu labels; the full section name goes in the tooltip. */
const SHORT: Record<string, string> = {
  "Ask HR anything, anonymously": "Ask anonymously",
  "Documents & learning": "Documents",
  "Feedback & surveys": "Surveys",
  "Feedback & survey insights": "Survey insights",
  "Your 90-day journey": "90-day journey",
  "Progress & outcomes": "Progress",
  "Risks & onboarding health": "Risks & health",
  "Waiting for your confirmation": "To confirm",
  "Evidence & knowledge checks": "Evidence",
  "Who needs attention": "Needs attention",
  "My responsibilities": "Responsibilities",
  "AI summary & interventions": "AI summary",
  "Phase-wise completion": "By phase",
  "Onboarding pods": "Pods",
  "Journey templates": "Templates",
  "Anonymous questions": "Questions",
  "Department trends": "Departments",
  "Organisation overview": "Overview",
  "Add new joiner": "Add joiner",
  "Early exits (first 90 days)": "Early exits",
  "Leaving or not joining": "Leaving",
};
export function shortLabel(title: string): string {
  return SHORT[title] ?? title;
}
