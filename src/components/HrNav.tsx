"use client";
// The sidebars of the HR and manager pages: the shared SectionSidebar (src/components/SectionSidebar.tsx) with each
// page's groups. HR: src/lib/hrTabs.ts. Manager: src/lib/managerNav.ts — buddies get only their own sections.
import { HR_NAV } from "@/lib/hrTabs";
import { managerNavFor } from "@/lib/managerNav";
import type { Employee, Snapshot } from "@/lib/types";
import { warmGroup } from "./hr/tabImports";
import { SectionSidebar, SectionSidebarPlaceholder, useSection } from "./SectionSidebar";

const AI_ROOM = "/hr/ai";

export const useHrSection = () => useSection(HR_NAV);
export const useManagerSection = (me: Employee) => useSection(managerNavFor(me.role));

export function HrNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  return <SectionSidebar cfg={HR_NAV} snap={snap} me={me} compact={compact} warm={warmGroup} phoneLink={me?.role === "hr" ? { href: `${AI_ROOM}?as=${me.id}`, label: "AI Control Room" } : null} />;
}

/** Manager or buddy: which groups depends on who is viewing, so until that's known the column holds its place. */
export function ManagerNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  if (!me) return <SectionSidebarPlaceholder compact={compact} />;
  return <SectionSidebar key={me.role} cfg={managerNavFor(me.role)} snap={snap} me={me} compact={compact} />;
}
