"use client";
import { useData } from "@/lib/client/data";
import { useIdentity } from "@/lib/client/identity";
import type { Phase, Snapshot } from "@/lib/types";
import { joinersOf } from "@/lib/views";
import { AppShell } from "./AppShell";
import { FeedbackList } from "./ManagerDashboard";
import { ActivityPanel, TaskRow } from "./shared";
import { Bar, Empty, Section, Tag } from "./ui";

export function HrDashboard() {
  const { snap } = useData();
  const me = useIdentity(snap, "hr");
  return <AppShell me={me}>{snap && me && <HrView snap={snap} meId={me.id} />}</AppShell>;
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {sub && <div className="text-xs text-fg-3">{sub}</div>}
    </div>
  );
}

function HrView({ snap, meId }: { snap: Snapshot; meId: string }) {
  const me = snap.employees.find((e) => e.id === meId)!;
  const all = joinersOf(snap);
  const avg = all.length ? Math.round(all.reduce((s, j) => s + j.progress, 0) / all.length) : 0;
  const overdue = all.flatMap((j) => j.overdue).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const mandatoryLate = overdue.filter((t) => t.mandatory).length;
  const depts = [...new Set(all.map((j) => j.joiner.department))].map((d) => {
    const list = all.filter((j) => j.joiner.department === d);
    return {
      dept: d,
      count: list.length,
      avg: Math.round(list.reduce((s, j) => s + j.progress, 0) / list.length),
      expected: Math.round(list.reduce((s, j) => s + j.expected, 0) / list.length),
      overdue: list.reduce((s, j) => s + j.overdue.length, 0),
    };
  });
  const surveys = snap.feedback.filter((f) => f.kind.endsWith("_survey"));
  const avgSurvey = surveys.length ? (surveys.reduce((s, f) => s + (f.rating ?? 0), 0) / surveys.length).toFixed(1) : "—";

  return (
    <div className="space-y-4">
      <div>
        <p className="label">HR · People Partner</p>
        <h1 className="text-2xl font-semibold">Onboarding overview</h1>
        <p className="text-sm text-fg-2">{me.name} · all departments</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Joiners" value={all.length} sub={`${depts.length} departments`} />
        <Stat label="Avg progress" value={`${avg}%`} sub="computed from tasks" />
        <Stat label="Overdue tasks" value={overdue.length} sub={`${mandatoryLate} mandatory / compliance`} />
        <Stat label="Survey score" value={avgSurvey} sub={`${surveys.length} surveys, out of 5`} />
      </div>

      <Section title="Employee × phase completion" hint="Share of each phase done (in-progress counts half). Red = something overdue in that phase.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="text-xs text-fg-3">
                <th className="py-2 pr-3 font-medium">Joiner</th>
                <th className="py-2 pr-3 font-medium">Day</th>
                {(["pre", "onboarding", "post"] as Phase[]).map((p) => (
                  <th key={p} className="py-2 pr-3 font-medium capitalize">{p === "pre" ? "Pre-joining" : p === "onboarding" ? "Onboarding" : "Post"}</th>
                ))}
                <th className="py-2 font-medium">Overall</th>
              </tr>
            </thead>
            <tbody>
              {all.map((j) => (
                <tr key={j.joiner.id} className="border-t border-line">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium">{j.joiner.name}</div>
                    <div className="text-xs text-fg-3">{j.joiner.department}</div>
                  </td>
                  <td className="py-2.5 pr-3 text-fg-2">{j.day}</td>
                  {(["pre", "onboarding", "post"] as Phase[]).map((p) => {
                    const late = j.overdue.some((t) => t.phase === p);
                    const pct = j.phases[p].pct;
                    return (
                      <td key={p} className="py-2.5 pr-3">
                        <span
                          className={`inline-block min-w-14 rounded-md px-2 py-1 text-center text-xs font-medium ${late ? "bg-bad-soft text-bad" : pct === 100 ? "bg-ok-soft text-ok" : "bg-surface-2 text-fg-2"}`}
                          title={`${j.phases[p].done}/${j.phases[p].total} completed`}
                        >
                          {pct}%
                        </span>
                      </td>
                    );
                  })}
                  <td className="py-2.5 font-semibold">{j.progress}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Section title="Pending & overdue" hint="Every overdue task in the org, oldest first">
            {overdue.length === 0 ? (
              <Empty>Nothing overdue</Empty>
            ) : (
              <ul className="space-y-2">
                {overdue.slice(0, 12).map((t) => (
                  <TaskRow key={t.id} task={t} snap={snap} me={me} showJoiner />
                ))}
              </ul>
            )}
            {overdue.length > 12 && <p className="mt-2 text-xs text-fg-3">+ {overdue.length - 12} more</p>}
          </Section>
        </div>
        <div className="space-y-4">
          <Section title="Department trends" hint="Average progress vs what's expected by today">
            <ul className="space-y-3">
              {depts.map((d) => (
                <li key={d.dept}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="font-medium">{d.dept}</span>
                    <span className="text-xs text-fg-3">
                      {d.avg}% · expected {d.expected}% {d.overdue > 0 && <Tag tone="bad">{d.overdue} late</Tag>}
                    </span>
                  </div>
                  <Bar pct={d.avg} tone={d.avg < d.expected - 15 ? "bad" : "accent"} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Feedback &amp; surveys" hint="Latest manager notes, buddy notes and survey answers">
            <FeedbackList snap={snap} ids={all.map((j) => j.joiner.id)} limit={8} />
          </Section>
          <ActivityPanel snap={snap} limit={10} />
        </div>
      </div>
    </div>
  );
}
