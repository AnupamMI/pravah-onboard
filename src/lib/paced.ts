// Paced content: "Today's 15 minutes". Learning is released by journey day (the start date of the activity that
// links it) instead of all at once; the full library stays open. Pure rules.
import { formatDate } from "./dates";
import type { DocumentRow, Task, TemplateActivity } from "./types";

export const PACED = {
  DAILY_MINUTES: 15,
  WPM: 200,
  MAX_ITEMS: 3,
  /** A 2-minute summary: reading it is about this long. */
  SUMMARY_MINUTES: 2,
} as const;

export const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
export const readMinutes = (doc: Pick<DocumentRow, "body">) => Math.max(1, Math.ceil(words(doc.body) / PACED.WPM));

export interface LearningItem {
  doc: DocumentRow;
  task: Task;
  /** Day the item is released (the linked activity's start date). */
  releases: string;
  minutes: number;
  done: boolean;
}

/** Every learning item for a joiner: each document linked from one of their tasks, released on the task's start date. */
export function learningItems(joinerId: string, tasks: Task[], activities: TemplateActivity[], documents: DocumentRow[]): LearningItem[] {
  const seen = new Set<string>();
  const out: LearningItem[] = [];
  for (const t of tasks.filter((x) => x.employee_id === joinerId).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.due_date.localeCompare(b.due_date))) {
    const act = activities.find((a) => a.id === t.activity_id);
    for (const r of act?.resources ?? []) {
      const doc = r.doc_id ? documents.find((d) => d.id === r.doc_id && d.approved) : undefined;
      if (!doc || seen.has(doc.id)) continue;
      seen.add(doc.id);
      const read = t.read_progress?.[doc.id]?.end || (t.verify === "none" && t.opened_docs?.includes(doc.id));
      out.push({ doc, task: t, releases: t.start_date, minutes: readMinutes(doc), done: t.status === "completed" || !!read });
    }
  }
  return out;
}

export interface TodaysLearning {
  today: LearningItem[];
  minutes: number;
  released: number;
  total: number;
  next: { date: string; title: string } | null;
}

/** Released, not yet read, most urgent first, up to 15 minutes (always at least one item if any is waiting). */
export function todaysLearning(items: LearningItem[], today: string): TodaysLearning {
  const released = items.filter((i) => i.releases <= today);
  const waiting = released.filter((i) => !i.done).sort((a, b) => a.task.due_date.localeCompare(b.task.due_date) || a.releases.localeCompare(b.releases));
  const pick: LearningItem[] = [];
  let minutes = 0;
  for (const i of waiting) {
    if (pick.length >= PACED.MAX_ITEMS) break;
    if (pick.length && minutes + i.minutes > PACED.DAILY_MINUTES) continue;
    pick.push(i);
    minutes += i.minutes;
  }
  const upcoming = items.filter((i) => i.releases > today).sort((a, b) => a.releases.localeCompare(b.releases))[0];
  return { today: pick, minutes, released: released.length, total: items.length, next: upcoming ? { date: upcoming.releases, title: upcoming.doc.title } : null };
}

export const releaseLine = (t: TodaysLearning) => (t.next ? `Next up on ${formatDate(t.next.date)}: ${t.next.title}` : t.total ? "Everything in your plan is released." : "");
