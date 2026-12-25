"use client";
// "Today's 15 minutes": learning released by journey day, most urgent first. The full library stays open below.
import { BookOpen, Clock } from "lucide-react";
import { formatDate } from "@/lib/dates";
import { learningItems, releaseLine, todaysLearning } from "@/lib/paced";
import type { Employee, Snapshot } from "@/lib/types";
import { Empty, Section } from "./ui";

export function TodaysLearning({ snap, me, onOpen }: { snap: Snapshot; me: Employee; onOpen: (docId: string) => void }) {
  const items = learningItems(me.id, snap.tasks, snap.activities, snap.documents);
  const t = todaysLearning(items, snap.today);
  return (
    <Section title="Today's 15 minutes" subtitle="Learning released by journey day — one small step at a time" icon={Clock} info="paced">
      {t.today.length === 0 ? (
        <Empty title={t.total ? "You're up to date" : "Nothing to read yet"}>{t.total ? `Everything released so far is read. ${releaseLine(t)}` : "Learning appears here as your plan reaches it."}</Empty>
      ) : (
        <ul className="space-y-2">
          {t.today.map((i) => (
            <li key={i.doc.id}>
              <button type="button" onClick={() => onOpen(i.doc.id)} className="flex w-full items-center gap-3 rounded-[12px] border-[1.5px] border-line px-3 py-2.5 text-left hover:border-edge hover:bg-raised">
                <BookOpen className="h-4 w-4 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{i.doc.title}</span>
                  <span className="meta block truncate">
                    For “{i.task.title}” · {i.task.due_date < snap.today ? `was due ${formatDate(i.task.due_date)}` : `due ${formatDate(i.task.due_date)}`}
                  </span>
                </span>
                <span className="num shrink-0 text-[14px]">{i.minutes} min read</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="meta mt-3">
        {t.released} of {t.total} items released · start with the 2-minute summary, then read the full document. {t.today.length > 0 && releaseLine(t)} The whole library stays open in “Documents &amp; learning”.
      </p>
    </Section>
  );
}
