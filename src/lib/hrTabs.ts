// The HR dashboard's tabs (?tab=people). Each tab lists its sections (id + full title) in page order, so the
// "On this page" rail can show every section — also ones in a tab that isn't loaded yet — and a click on one
// switches the tab first, then scrolls. Old links like /hr#anonymous-questions still work: tabOfSection().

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

/** The tab a section lives in (for #hash links), or null for an unknown id. */
export function tabOfSection(id: string): HrTabId | null {
  return HR_TABS.find((t) => t.sections.some((s) => s.id === id))?.id ?? null;
}

/** ?tab= wins; otherwise the tab of the #hash section (old links); otherwise Overview. */
export function pickHrTab(param: string | null, hash: string): HrTabId {
  return parseHrTab(param) ?? tabOfSection(decodeURIComponent(hash.replace(/^#/, ""))) ?? "overview";
}

/** The query string for a tab, keeping the other parameters (?as=, ?health=…). Always explicit (also
 *  ?tab=overview), so a #hash from an old link can't pull the page back to another tab. */
export function hrTabQuery(params: URLSearchParams, tab: HrTabId): string {
  const next = new URLSearchParams(params.toString());
  next.set("tab", tab);
  return `?${next.toString()}`;
}
