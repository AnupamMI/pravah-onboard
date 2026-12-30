// The HR dashboard's navigation: five groups (Overview, People, Feedback, AI, Tools), each with its sections (id +
// full title) in page order. The left sidebar (src/components/HrNav.tsx) shows one group open at a time and the page
// shows ONE section: /hr?section=meetings. Old links still work: ?tab=people (→ that group's first section),
// ?tab=people#add-joiner and /hr#anonymous-questions (→ that section) — pickHrSection().

export type HrTabId = "overview" | "people" | "feedback" | "ai" | "tools";
export type HrTab = { id: HrTabId; label: string; sections: { id: string; title: string }[] };

export const HR_TABS: HrTab[] = [
  {
    id: "overview",
    label: "Overview",
    sections: [
      { id: "organisation-overview", title: "Organisation overview" },
      { id: "risks-and-onboarding-health", title: "Risks & onboarding health" },
      { id: "phase-wise-completion", title: "Phase-wise completion" },
      { id: "pending-and-overdue", title: "Pending & overdue" },
      { id: "department-trends", title: "Department trends" },
      { id: "early-exits", title: "Early exits (first 90 days)" },
    ],
  },
  {
    id: "people",
    label: "People",
    sections: [
      { id: "waiting-for-your-confirmation", title: "Waiting for your confirmation" },
      { id: "evidence-and-knowledge-checks", title: "Evidence & knowledge checks" },
      { id: "meetings", title: "Meetings" },
      { id: "add-joiner", title: "Add new joiner" },
      { id: "journey-templates", title: "Journey templates" },
      { id: "exits", title: "Leaving or not joining" },
      { id: "exit-letters", title: "Exit letters" },
      { id: "arrival-support", title: "Arrival support" },
      { id: "pre-joining-documents", title: "Pre-joining documents" },
      { id: "missing-acknowledgements", title: "Missing acknowledgements" },
      { id: "onboarding-pods", title: "Onboarding pods" },
    ],
  },
  {
    id: "feedback",
    label: "Feedback",
    sections: [
      { id: "feedback-and-survey-insights", title: "Feedback & survey insights" },
      { id: "anonymous-questions", title: "Anonymous questions" },
      { id: "question-insights", title: "Question insights" },
      { id: "content-gaps", title: "Content gaps" },
      { id: "joiner-circle", title: "Joiner Circle" },
    ],
  },
  {
    id: "ai",
    label: "AI",
    sections: [
      { id: "agents", title: "What your AI team found" },
      { id: "approvals", title: "Approval queue" },
      { id: "ai-summary-and-interventions", title: "AI summary & interventions" },
      { id: "ai-control-room", title: "AI Control Room" },
      { id: "activity", title: "Activity" },
    ],
  },
  { id: "tools", label: "Tools", sections: [{ id: "time-slider", title: "Time slider" }] },
];

export const HR_TAB_IDS = HR_TABS.map((t) => t.id);

export function parseHrTab(v: string | null | undefined): HrTabId | null {
  return HR_TAB_IDS.includes(v as HrTabId) ? (v as HrTabId) : null;
}

/** The group a section lives in, or null for an unknown id. */
export function tabOfSection(id: string): HrTabId | null {
  return HR_TABS.find((t) => t.sections.some((s) => s.id === id))?.id ?? null;
}

// ------------------------------------------------------------------ one section at a time (?section=)
/** What /hr shows with no section in the URL: Overview › Organisation overview (with the headline numbers). */
export const HR_DEFAULT_SECTION = "organisation-overview";
export const HR_SECTION_IDS = HR_TABS.flatMap((t) => t.sections.map((s) => s.id));

export function parseHrSection(v: string | null | undefined): string | null {
  return v && HR_SECTION_IDS.includes(v) ? v : null;
}

/** ?section= wins; then an old #hash section; then an old ?tab= (its first section); otherwise the default. */
export function pickHrSection(section: string | null, tab: string | null, hash: string): string {
  const fromHash = parseHrSection(decodeURIComponent(hash.replace(/^#/, "")));
  const group = parseHrTab(tab);
  return parseHrSection(section) ?? fromHash ?? (group ? HR_TABS.find((t) => t.id === group)!.sections[0].id : HR_DEFAULT_SECTION);
}

/** True when the URL still uses an old form (?tab= or a #section) and should be rewritten to ?section=. */
export function isLegacyHrUrl(params: URLSearchParams, hash: string): boolean {
  return params.has("tab") || (!params.get("section") && !!parseHrSection(decodeURIComponent(hash.replace(/^#/, ""))));
}

/** The query string for a section, keeping the other parameters (?as=, ?health=, ?type=…) and dropping ?tab=. */
export function hrSectionQuery(params: URLSearchParams, section: string): string {
  const next = new URLSearchParams(params.toString());
  next.delete("tab");
  next.set("section", section);
  return `?${next.toString()}`;
}

export const hrSectionTitle = (id: string) => HR_TABS.flatMap((t) => t.sections).find((s) => s.id === id)?.title ?? id;

/** Accordion: clicking a group heading opens it (only one open at a time). Clicking the open group closes it — except
 *  the group of the section on screen, which stays open; closing another group falls back to that active group. */
export function nextOpenGroup(open: HrTabId | null, clicked: HrTabId, active: HrTabId): HrTabId {
  return clicked !== open ? clicked : active;
}

/** Arrow-key movement through the sidebar's visible items (wraps around); Home / End jump to the ends. */
export function moveFocus(index: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
