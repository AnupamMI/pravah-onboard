"use client";
// Day-1 readiness page for someone who hasn't started yet: countdown, what to bring, where to go, who meets them,
// the Day-1 schedule, their manager and buddy, the pre-joining checklist, and an .ics file for their calendar.
import { CalendarPlus, CheckCircle2, Circle, Clock, MapPin, Package, Rocket, Users } from "lucide-react";
import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { buildIcs, day1Events, daysToStart, OFFICE } from "@/lib/ics";
import type { Employee, Snapshot } from "@/lib/types";
import { joinerSummary } from "@/lib/views";
import { SectionLink } from "./SectionSidebar";
import { PersonRow, Section } from "./ui";

export function Day1Readiness({ snap, me }: { snap: Snapshot; me: Employee }) {
  const s = joinerSummary(snap, me);
  const days = daysToStart(me, snap.today);
  const [saved, setSaved] = useState(false);
  if (days === null || !me.joining_date) return null;
  const pre = s.tasks.filter((t) => t.phase === "pre").sort((a, b) => a.due_date.localeCompare(b.due_date));
  const expDone = snap.feedback.some((f) => f.employee_id === me.id && f.kind === "expectations");
  const events = day1Events(me, s.tasks, snap.employees);
  const download = () => {
    // Built in the browser; nothing is sent anywhere.
    const blob = new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `acevector-day1-${me.name.split(" ")[0].toLowerCase()}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  };

  return (
    <Section title="Your first day" subtitle={`${formatDate(me.joining_date)} at the AceVector office — everything you need, in one place`} icon={Rocket} info="readiness">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-8">
        <div className="space-y-6">
          <div className="panel border-2 border-edge bg-accent-soft p-5 text-center">
            <div className="num text-[56px] leading-none">{days}</div>
            <div className="mt-2 text-[19px] leading-[26px] font-semibold">{days === 0 ? "Today's the day — welcome!" : days === 1 ? "day to go" : "days to go"}</div>
            <p className="meta mt-1">Day 1: {formatDate(me.joining_date)}, from 9:30 am</p>
            <button type="button" className="btn-primary mt-4" onClick={download}>
              <CalendarPlus className="h-4 w-4" aria-hidden /> Add to calendar
            </button>
            <p className="meta mt-2">{saved ? "Downloaded — open the .ics file to add it." : `${events.length} events: ${events.map((e) => e.title.split(",")[0].replace(" at AceVector", "")).join(", ")}`}</p>
          </div>

          <div>
            <h3 className="label mb-2 flex items-center gap-1.5">
              <MapPin className="h-4 w-4" aria-hidden /> Where to go
            </h3>
            <p className="font-semibold">{OFFICE.name}</p>
            <p>{OFFICE.address}</p>
            <p className="meta">{OFFICE.reception}</p>
            <a className="btn mt-2" href={OFFICE.mapUrl} target="_blank" rel="noreferrer">
              Open map
            </a>
            <p className="meta mt-1">Fictional office for the demo — the map shows the street only.</p>
          </div>

          <div>
            <h3 className="label mb-2 flex items-center gap-1.5">
              <Users className="h-4 w-4" aria-hidden /> Who meets you
            </h3>
            <p>{s.buddy ? <><b>{s.buddy.name}</b>, your buddy, meets you at reception at 9:30.</> : "Your People Partner meets you at reception at 9:30."}</p>
            <div className="mt-2 divide-y-[1.5px] divide-line">
              <PersonRow person={s.manager} role="Manager · goals & feedback" />
              <PersonRow person={s.buddy} role="Buddy · how things really work" />
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div>
            <h3 className="label mb-2 flex items-center gap-1.5">
              <Clock className="h-4 w-4" aria-hidden /> Day-1 schedule
            </h3>
            <ol className="overflow-hidden rounded-[10px] border-2 border-edge">
              {OFFICE.schedule.map((x) => (
                <li key={x.time} className="flex gap-3 border-t-[1.5px] border-line bg-surface px-3 py-2.5 first:border-t-0">
                  <span className="num w-12 shrink-0">{x.time}</span>
                  <span>{x.what}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3 className="label mb-2 flex items-center gap-1.5">
              <Package className="h-4 w-4" aria-hidden /> What to bring
            </h3>
            <ul className="space-y-1.5">
              {OFFICE.bring.map((b) => (
                <li key={b} className="flex gap-2">
                  <span aria-hidden>•</span>
                  {b}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="label mb-2">Pre-joining checklist</h3>
            {pre.length ? (
              <ul className="space-y-2">
                {pre.map((t) => (
                  <li key={t.id} className="flex items-start gap-2">
                    {t.status === "completed" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="Done" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-fg-2" aria-label="Not done yet" />}
                    <span className="min-w-0">
                      <span className={t.status === "completed" ? "text-fg-2 line-through" : "font-semibold"}>{t.title}</span>
                      <span className="meta block">
                        {t.owner_role === "joiner" ? "You" : t.owner_role === "it" ? "IT Helpdesk" : (snap.employees.find((e) => e.id === t.owner_id)?.name ?? t.owner_role)} · by {formatDate(t.due_date)}
                      </span>
                    </span>
                  </li>
                ))}
                <li className="flex items-start gap-2">
                  {expDone ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="Done" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-fg-2" aria-label="Not done yet" />}
                  <span className="min-w-0">
                    <SectionLink to="expectations" className={expDone ? "text-fg-2 line-through" : "font-semibold text-accent-text underline-offset-2 hover:underline"}>
                      Expectation check: 3 short questions
                    </SectionLink>
                    <span className="meta block">You · before Day 1 (not a plan task)</span>
                  </span>
                </li>
              </ul>
            ) : (
              <p className="meta">Nothing to do before Day 1 — see you soon.</p>
            )}
          </div>
        </div>
      </div>
    </Section>
  );
}
