"use client";
// Buddies have no dashboard of their own in the brief; this slim view (manager page, ?as=<buddy>) lets them confirm
// the meetings their joiners mark done and see the tasks they own.
import { MeetingsSection } from "./Meetings";
import { ListChecks } from "lucide-react";
import { byUrgency } from "@/lib/rules";
import type { Employee, Snapshot } from "@/lib/types";
import { joinersOf } from "@/lib/views";
import { ActivityPanel } from "./shared";
import { TaskList } from "./TaskList";
import { PageHeader, Section } from "./ui";
import { VerifyQueue } from "./Verification";
import { BUDDY_NAV } from "@/lib/managerNav";
import { useManagerSection } from "./HrNav";
import { OneSection } from "./SectionSidebar";

export function BuddyView({ snap, me }: { snap: Snapshot; me: Employee }) {
  const mine = joinersOf(snap, (j) => j.buddy_id === me.id);
  const section = useManagerSection(me);
  const owned = mine.flatMap((s) => s.tasks).filter((t) => t.owner_id === me.id && t.status !== "completed").sort(byUrgency(snap.today));
  return (
    <div className="space-y-8">
      <PageHeader eyebrow={`Buddy · ${me.department}`} title={`${me.name.split(" ")[0]}'s buddies`} highlight="buddies" subtitle={`You're the buddy for ${mine.map((m) => m.joiner.name.split(" ")[0]).join(" and ") || "nobody yet"}. Confirm what happened.`} />
      {/* One section at a time, picked in the sidebar (buddy mode: only the sections below — src/lib/managerNav.ts). */}
      <OneSection cfg={BUDDY_NAV} section={section}>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <VerifyQueue snap={snap} me={me} />
        <Section title="Your items" subtitle="Activities you own for your joiners, most urgent first" icon={ListChecks} info="pending">
          <TaskList tasks={owned} snap={snap} me={me} showJoiner limit={5} emptyTitle="Nothing open" emptyText="You have no open activities for your joiners." />
        </Section>
      </div>
      <MeetingsSection snap={snap} me={me} mode="team" />
      <ActivityPanel snap={snap} me={me} />
      </OneSection>
    </div>
  );
}
