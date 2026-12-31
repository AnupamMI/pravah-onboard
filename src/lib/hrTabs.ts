// The HR dashboard's navigation: five groups (Overview, People, Feedback, AI, Tools), each with its sections (id +
// full title) in page order. The left sidebar (src/components/HrNav.tsx) shows one group open at a time and the page
// shows ONE section: /hr?section=meetings. Old links still work: ?tab=people (→ that group's first section),
// ?tab=people#add-joiner and /hr#anonymous-questions (→ that section) — pickHrSection().

import { findSection, isLegacyUrl, moveFocus, nextOpenGroup, parseSection, pickSection, sectionQuery, type NavConfig, type NavGroup } from "./sectionNav";

export type HrTabId = "overview" | "people" | "feedback" | "ai" | "tools";
export type HrTab = NavGroup<HrTabId>;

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
      { id: "skip-level-conversations", title: "Skip-level conversations" },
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
      { id: "ceo-cohort-questions", title: "CEO cohort questions" },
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
      { id: "what-worked-for-past-joiners", title: "What worked for past joiners" },
      { id: "activity", title: "Activity" },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    sections: [
      { id: "time-slider", title: "Time slider" },
      { id: "integrations", title: "Integrations" },
      { id: "business-overview", title: "Business overview" },
    ],
  },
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
// The shared logic is in src/lib/sectionNav.ts; these are the HR page's names for it.
/** What /hr shows with no section in the URL: Overview › Organisation overview (with the headline numbers). */
export const HR_DEFAULT_SECTION = "organisation-overview";
export const HR_NAV: NavConfig = { name: "HR", groups: HR_TABS, defaultSection: HR_DEFAULT_SECTION };

export const parseHrSection = (v: string | null | undefined) => parseSection(HR_TABS, v);
/** ?section= wins; then an old #hash section; then an old ?tab= (its first section); otherwise the default. */
export const pickHrSection = (section: string | null, tab: string | null, hash: string) => pickSection(HR_NAV, section, tab, hash);
export const isLegacyHrUrl = (params: URLSearchParams, hash: string) => isLegacyUrl(HR_TABS, params, hash);
export const hrSectionQuery = sectionQuery;
export const hrSectionTitle = (id: string) => findSection(HR_TABS, id)?.title ?? id;
export { moveFocus, nextOpenGroup };
