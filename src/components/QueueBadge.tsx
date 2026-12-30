"use client";
// Header chip: open proposals the viewer can decide. Its own small file, so the header doesn't load the agent board.
import { Inbox } from "lucide-react";
import Link from "next/link";
import { queueFor } from "@/lib/agents/view";
import type { Employee, Snapshot } from "@/lib/types";
import { Tip, TipBody } from "./Tip";

/** Small count for the header: open proposals the viewer can decide. */
export function QueueBadge({ snap, me }: { snap: Snapshot; me: Employee }) {
  const n = queueFor(snap, me).length;
  if (me.role !== "hr" && me.role !== "manager") return null;
  return (
    <Tip content={<TipBody title="Approval queue" lines={[`${n} agent proposal${n === 1 ? "" : "s"} waiting for your decision.`, "Nothing is sent until you approve."]} />}>
      {/* The queue is a section of the dashboard: HR › AI › Approval queue (also from the AI Control Room); manager › Approvals › Approval queue. */}
      <Link href={`/${me.role === "hr" ? "hr" : "manager"}?as=${me.id}&section=approvals`} scroll={false} className={`chip ${n ? "bg-warn-soft" : "bg-neutral-soft"} hover:brightness-95`} aria-label={`${n} to approve — approval queue`}>
        <Inbox className="h-3 w-3" aria-hidden />
        <span className="num">{n}</span>{" "}
        <span className="hidden sm:inline">to approve</span>
      </Link>
    </Tip>
  );
}
