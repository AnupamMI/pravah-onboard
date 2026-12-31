// The manager page's sidebar: four groups, one section on screen at a time (/manager?section=approvals). Buddies use
// the same page in a slim mode: they get only the groups and sections their page has (no empty groups).
// Shared logic: src/lib/sectionNav.ts. Titles match each section's heading (its id is the slug of it).
import { sectionIds, type NavConfig, type NavGroup } from "./sectionNav";
import type { Role } from "./types";

export type ManagerGroupId = "overview" | "approvals" | "joiners" | "meetings";

const MANAGER_GROUPS: NavGroup<ManagerGroupId>[] = [
  {
    id: "overview",
    label: "Overview",
    sections: [
      { id: "agents", title: "What your AI team found" },
      { id: "who-needs-attention", title: "Who needs attention", label: "Needs attention" },
      { id: "overdue-trend", title: "Overdue trend" },
    ],
  },
  {
    id: "approvals",
    label: "Approvals",
    sections: [
      { id: "approvals", title: "Approval queue" },
      { id: "waiting-for-your-confirmation", title: "Waiting for your confirmation", label: "To confirm" },
    ],
  },
  {
    id: "joiners",
    label: "My joiners",
    sections: [
      { id: "my-joiners", title: "My joiners" },
      { id: "pending-and-overdue", title: "Pending & overdue" },
      { id: "my-responsibilities", title: "My responsibilities", label: "Responsibilities" },
      { id: "exits", title: "Leaving or not joining", label: "Leaving" },
      // Joiners whose Day-45 skip-level conversation this manager holds (their manager's manager).
      { id: "skip-level-conversations", title: "Skip-level conversations", label: "Skip-level" },
      // Buddy mode only (a buddy's own open activities).
      { id: "your-items", title: "Your items" },
    ],
  },
  {
    id: "meetings",
    label: "Meetings & feedback",
    sections: [
      { id: "meetings", title: "Meetings" },
      { id: "recent-feedback", title: "Recent feedback" },
      { id: "activity", title: "Activity" },
    ],
  },
];

/** The sections a buddy's page has today (src/components/BuddyView.tsx). */
export const BUDDY_SECTIONS = ["waiting-for-your-confirmation", "your-items", "meetings", "activity"];
const BUDDY_ONLY = ["your-items"];

/** Keep only the listed sections, and drop groups left empty. */
function only(groups: NavGroup<ManagerGroupId>[], keep: (id: string) => boolean): NavGroup<ManagerGroupId>[] {
  return groups.map((g) => ({ ...g, sections: g.sections.filter((s) => keep(s.id)) })).filter((g) => g.sections.length > 0);
}

export const MANAGER_DEFAULT_SECTION = "agents";
export const MANAGER_NAV: NavConfig = { name: "Manager", groups: only(MANAGER_GROUPS, (id) => !BUDDY_ONLY.includes(id)), defaultSection: MANAGER_DEFAULT_SECTION };
const buddyGroups = only(MANAGER_GROUPS, (id) => BUDDY_SECTIONS.includes(id));
export const BUDDY_NAV: NavConfig = { name: "Buddy", groups: buddyGroups, defaultSection: sectionIds(buddyGroups)[0] };

export const managerNavFor = (role: Role | undefined): NavConfig => (role === "buddy" ? BUDDY_NAV : MANAGER_NAV);
