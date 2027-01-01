"use client";
// The sidebars of the HR and manager pages: the shared SectionSidebar (src/components/SectionSidebar.tsx) with each
// page's groups. HR: src/lib/hrTabs.ts. Manager: src/lib/managerNav.ts — buddies get only their own sections.
// Joiner: src/lib/joinerNav.ts — day-dependent cards appear in the menu only on the days the page shows them.
import { useMemo } from "react";
import { useLocalRunInFlight } from "@/lib/client/runInFlight";
import { buildControlRoom } from "@/lib/controlRoom";
import { exitOf } from "@/lib/exits";
import { HR_NAV } from "@/lib/hrTabs";
import { joinerNavFor } from "@/lib/joinerNav";
import { managerNavFor } from "@/lib/managerNav";
import type { Employee, Snapshot } from "@/lib/types";
import { warmGroup } from "./hr/tabImports";
import { SectionSidebar, SectionSidebarPlaceholder, useSection, type Mark } from "./SectionSidebar";


export const useHrSection = () => useSection(HR_NAV);
export const useJoinerSection = (snap: Snapshot, me: Employee) => useSection(joinerNavFor(snap, me));
export const useManagerSection = (me: Employee) => useSection(managerNavFor(me.role));

export function HrNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  const ai = useAiRoomMark(snap, me);
  return <SectionSidebar cfg={HR_NAV} snap={snap} me={me} compact={compact} warm={warmGroup} marks={ai ? { "ai-control-room": ai } : undefined} />;
}

/** HR › AI › AI Control Room's status dot: running while an agent run is in progress (this tab's own run shows at
 *  once), else urgent when urgent items wait for a person — the same numbers as the Control Room. */
function useAiRoomMark(snap: Snapshot | null, me: Employee | null): Mark | null {
  const room = useMemo(() => (snap && me?.role === "hr" ? buildControlRoom(snap, me, [], Date.parse(`${snap.today}T12:00:00Z`)) : null), [snap, me]);
  const local = useLocalRunInFlight();
  if (me?.role !== "hr") return null;
  if (local || room?.run?.running === true) return { state: "running", label: "agents running" };
  const urgent = room?.waiting.urgent ?? 0;
  return urgent > 0 ? { state: "urgent", label: `${urgent} urgent` } : null;
}

/** Manager or buddy: which groups depends on who is viewing, so until that's known the column holds its place. */
export function ManagerNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  if (!me) return <SectionSidebarPlaceholder compact={compact} />;
  return <SectionSidebar key={me.role} cfg={managerNavFor(me.role)} snap={snap} me={me} compact={compact} />;
}

/** Joiner: the menu depends on their journey day, so until the data is there the column holds its place. A joiner
 *  who has left gets their short exit page, without a menu. */
export function JoinerNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  if (!snap || !me) return <SectionSidebarPlaceholder compact={compact} />;
  if (exitOf(snap, me.id)) return <div aria-hidden />;
  return <SectionSidebar cfg={joinerNavFor(snap, me)} snap={snap} me={me} compact={compact} />;
}
