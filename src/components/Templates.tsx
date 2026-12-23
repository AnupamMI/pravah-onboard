"use client";
// Read-only view of journey templates — templates are data (rows), not code.
import { Layers } from "lucide-react";
import { useState } from "react";
import { describeMatch } from "@/lib/journey";
import type { Phase, Snapshot, VerifyKind } from "@/lib/types";
import { Chevron, Collapse, Section, Tag } from "./ui";

const EVIDENCE: Record<VerifyKind, string> = { none: "—", quiz: "Quiz", quiz_ack: "Quiz + ack", confirm: "Confirm", hr_verify: "HR verifies" };

const PHASE: Record<Phase, string> = { pre: "Pre-joining", onboarding: "Day 1–30", post: "Day 30–90" };
const OWNER: Record<string, string> = { joiner: "Joiner", manager: "Manager", buddy: "Buddy", hr: "HR", it: "IT" };

export function JourneyTemplates({ snap }: { snap: Snapshot }) {
  const [open, setOpen] = useState<string | null>(null);
  const templates = [...snap.templates].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
  return (
    <Section title="Journey templates" subtitle="Templates are data: each is a list of activities with a phase, owner and day offsets" icon={Layers} info="templates">
      <ul className="overflow-hidden rounded-[10px] border-2 border-edge bg-surface">
        {templates.map((t) => {
          const acts = snap.activities.filter((a) => a.template_id === t.id).sort((a, b) => a.start_day - b.start_day || a.seq - b.seq);
          const users = snap.employees.filter((e) => e.role === "joiner" && snap.tasks.some((x) => x.employee_id === e.id && x.activity_id?.startsWith(`${t.id}__`))).length;
          const isOpen = open === t.id;
          return (
            <li key={t.id} className="border-t-[1.5px] border-line first:border-t-0">
              <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 text-left hover:bg-raised" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)}>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{t.name}</span>
                  <span className="meta block">Matches: {describeMatch(t.match_rules)}</span>
                </span>
                {t.is_default && <Tag>Default</Tag>}
                <span className="meta num whitespace-nowrap">
                  {acts.length} activities · {users} joiner{users === 1 ? "" : "s"}
                </span>
                <Chevron open={isOpen} />
              </button>
              <Collapse open={isOpen}>
                <div className="overflow-x-auto px-3 pb-3">
                  <table className="w-full min-w-[520px] text-left text-[13px]">
                    <thead>
                      <tr className="label">
                        <th className="py-1.5 pr-3 font-semibold">Activity</th>
                        <th className="py-1.5 pr-3 font-semibold">Phase</th>
                        <th className="py-1.5 pr-3 font-semibold">Owner</th>
                        <th className="py-1.5 pr-3 font-semibold">Evidence</th>
                        <th className="py-1.5 font-semibold">Days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {acts.map((a) => (
                        <tr key={a.id} className="border-t border-line">
                          <td className="py-1.5 pr-3">
                            {a.title} {a.mandatory && <span className="chip ml-1 bg-bad-soft">Mandatory</span>}
                          </td>
                          <td className="py-1.5 pr-3 whitespace-nowrap text-fg-2">{PHASE[a.phase]}</td>
                          <td className="py-1.5 pr-3 text-fg-2">{OWNER[a.owner_role]}</td>
                          <td className="py-1.5 pr-3 whitespace-nowrap text-fg-2">{EVIDENCE[a.verify ?? "none"]}</td>
                          <td className="num py-1.5 whitespace-nowrap text-fg-2">
                            {a.start_day === a.end_day ? `Day ${a.start_day}` : `Day ${a.start_day} → ${a.end_day}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Collapse>
            </li>
          );
        })}
      </ul>
      <p className="meta mt-3">To add a journey: add a template and its activities (seed rows in src/data/plan.ts, or rows in journey_templates / template_activities). Matching is by department or designation; nothing else changes.</p>
    </Section>
  );
}
