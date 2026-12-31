// The joiner page's sidebar: the same grouped sidebar as HR and manager (src/components/SectionSidebar.tsx), one view
// on screen at a time (/joiner?section=today). A view can show several cards together (`views`); each card's own id
// still works as a link (#this-week → Today), so old anchors, the tour and the landing page's links keep working.
// Cards that only make sense on some days are left out of the menu on the other days (same conditions as the page).
import { ARRIVAL } from "./arrival";
import { journeyDay } from "./dates";
import { sectionIds, type NavConfig, type NavGroup } from "./sectionNav";
import type { Employee, Snapshot } from "./types";

export type JoinerGroupId = "home" | "learn" | "people" | "voice" | "progress";

/** Which day-dependent cards the page shows (the same conditions as src/components/JoinerDashboard.tsx). */
export interface JoinerNavFlags {
  /** journey day (0 = the joining date; negative before it) */
  day: number;
  /** their Week-4 CEO cohort activity is open (the question box shows) */
  cohortOpen: boolean;
  /** they have the Functional Business Overview activity */
  hasOverview: boolean;
}

const ALL_GROUPS: NavGroup<JoinerGroupId>[] = [
  {
    id: "home",
    label: "Home",
    sections: [
      { id: "your-first-90-days", title: "Your first 90 days" },
      { id: "today", title: "Today" },
      { id: "recommended-for-you", title: "Recommended for you", label: "Recommended for you" },
      { id: "relocation-kit", title: "Relocation kit" },
    ],
  },
  {
    id: "learn",
    label: "Learn",
    sections: [
      { id: "learn-your-role", title: "Learn your role" },
      { id: "functional-business-overview", title: "Functional Business Overview", label: "Business overview" },
      { id: "documents-and-learning", title: "Documents & learning", label: "Documents" },
      { id: "your-90-day-journey", title: "Your 90-day journey", label: "90-day journey" },
    ],
  },
  {
    id: "people",
    label: "People",
    sections: [
      { id: "your-people", title: "Your people" },
      { id: "your-pod", title: "Your pod" },
      { id: "joiner-circle", title: "Joiner Circle" },
      { id: "meetings", title: "My meetings" },
      { id: "questions-for-the-ceo", title: "Questions for the CEO" },
    ],
  },
  {
    id: "voice",
    label: "Your voice",
    sections: [
      { id: "feedback-and-surveys", title: "Feedback & surveys", label: "Surveys" },
      { id: "ask-hr", title: "Ask HR anything, anonymously", label: "Ask anonymously" },
      { id: "ask-pravah", title: "Ask Pravah" },
    ],
  },
  {
    id: "progress",
    label: "Progress",
    sections: [
      { id: "progress-and-outcomes", title: "Progress & outcomes", label: "Progress" },
      { id: "from-your-pre-joining-pack", title: "From your pre-joining pack", label: "From your pre-joining" },
      { id: "activity", title: "Activity" },
    ],
  },
];

/** The cards each menu item shows besides its own section (element ids on the page). */
export const JOINER_VIEWS: Record<string, string[]> = {
  "your-first-90-days": ["next-objective", "since-last-visit"],
  today: ["your-first-day", "today-s-15-minutes", "this-week"],
  "your-people": ["skip-level-note"],
  "feedback-and-surveys": ["weekly-pulse", "expectations"],
  "progress-and-outcomes": ["progress-numbers"],
  "from-your-pre-joining-pack": ["documents-for-joining", "pre-joining-documents"],
};

export const JOINER_DEFAULT_SECTION = "your-first-90-days";

/** Menu items left out on days the page doesn't show their card. */
function hidden(f: JoinerNavFlags): Set<string> {
  const out = new Set<string>();
  if (f.day <= 0) for (const id of ["recommended-for-you", "learn-your-role"]) out.add(id);
  if (f.day > ARRIVAL.FIRST_DAYS) out.add("relocation-kit");
  if (!f.cohortOpen) out.add("questions-for-the-ceo");
  if (!f.hasOverview || f.day <= 0) out.add("functional-business-overview");
  return out;
}

export function joinerNav(f: JoinerNavFlags): NavConfig {
  const drop = hidden(f);
  const groups = ALL_GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => !drop.has(s.id)) })).filter((g) => g.sections.length > 0);
  return { name: "Your", groups, defaultSection: JOINER_DEFAULT_SECTION, views: JOINER_VIEWS };
}

/** Every item that can appear (the tour resolves its targets against this). */
export const JOINER_NAV_ALL: NavConfig = { name: "Your", groups: ALL_GROUPS, defaultSection: JOINER_DEFAULT_SECTION, views: JOINER_VIEWS };
export const JOINER_SECTION_IDS = sectionIds(ALL_GROUPS);

const OPEN = (status: string) => status !== "completed" && status !== "not_needed";

/** The flags from the data, for one joiner. */
export function joinerNavFlags(snap: Pick<Snapshot, "tasks" | "today">, me: Pick<Employee, "id" | "joining_date">): JoinerNavFlags {
  const mine = snap.tasks.filter((t) => t.employee_id === me.id);
  return {
    day: me.joining_date ? journeyDay(me.joining_date, snap.today) : 0,
    cohortOpen: mine.some((t) => t.id.endsWith("__cohort_ceo") && OPEN(t.status)),
    hasOverview: mine.some((t) => t.id.endsWith("__functional_overview")),
  };
}

export const joinerNavFor = (snap: Pick<Snapshot, "tasks" | "today">, me: Pick<Employee, "id" | "joining_date">) => joinerNav(joinerNavFlags(snap, me));
