// Weekly pulse: "How was your week?" — one tap a week (5 faces) and an optional "What blocked you?".
// Pure rules. The health score reads it as one signal; the Insight agent reads the blocker text as data.
import { addDays, diffDays } from "./dates";
import type { Pulse } from "./types";

export const PULSE = {
  /** A pulse at or below this is "low". */
  LOW_MAX: 2,
  /** Low this many weeks running (the latest pulses) → health signal. */
  LOW_WEEKS: 2,
  /** The latest pulse must be this recent to count. */
  RECENT_DAYS: 14,
  /** Points: enough to bring the score into Watch, and at least this many. */
  MIN_POINTS: 8,
  BLOCKER_MAX: 300,
  /** Belonging: "Not really" to "did you have someone you could ask for help?" this many weeks running → signal. */
  NO_HELP_WEEKS: 2,
  BELONGING_POINTS: 6,
} as const;

export const HELP_Q = "This week, did you have someone you could ask for help?";

export const PULSE_FACES: { score: number; emoji: string; label: string }[] = [
  { score: 1, emoji: "😣", label: "Very hard" },
  { score: 2, emoji: "😕", label: "Hard" },
  { score: 3, emoji: "😐", label: "Okay" },
  { score: 4, emoji: "🙂", label: "Good" },
  { score: 5, emoji: "😄", label: "Great" },
];
export const faceOf = (score: number) => PULSE_FACES.find((f) => f.score === score) ?? PULSE_FACES[2];

/** Monday of the week containing `date` (YYYY-MM-DD). */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDays(date, -dow);
}

/** A joiner's pulses up to today, oldest first. */
export function pulsesOf(pulses: Pulse[], employeeId: string, today: string): Pulse[] {
  return pulses.filter((p) => p.employee_id === employeeId && p.week_start <= today && p.created_at.slice(0, 10) <= today).sort((a, b) => a.week_start.localeCompare(b.week_start));
}

/** The joiner can give this week's pulse (they have joined and haven't answered this week yet). */
export function pulseDue(pulses: Pulse[], employeeId: string, joiningDate: string | null, today: string): boolean {
  if (!joiningDate || joiningDate > today) return false;
  const week = weekStart(today);
  return !pulses.some((p) => p.employee_id === employeeId && p.week_start === week);
}

/** Low pulse two weeks running: the last LOW_WEEKS pulses are all ≤ LOW_MAX and the latest is recent. */
export function lowPulseStreak(pulses: Pulse[], employeeId: string, today: string): Pulse[] | null {
  const mine = pulsesOf(pulses, employeeId, today);
  const last = mine.slice(-PULSE.LOW_WEEKS);
  if (last.length < PULSE.LOW_WEEKS) return null;
  if (!last.every((p) => p.score <= PULSE.LOW_MAX)) return null;
  if (diffDays(last[last.length - 1].week_start, today) > PULSE.RECENT_DAYS) return null;
  return last;
}

/** Trend for the small charts: the last `weeks` pulses, oldest first. */
export function pulseTrend(pulses: Pulse[], employeeId: string, today: string, weeks = 6): { week: string; score: number }[] {
  return pulsesOf(pulses, employeeId, today).slice(-weeks).map((p) => ({ week: p.week_start, score: p.score }));
}

/** "Steady", "Trending down" … from the last three pulses. */
export function trendLabel(trend: { score: number }[]): "trending down" | "trending up" | "steady" | null {
  if (trend.length < 2) return null;
  const last = trend.slice(-3).map((t) => t.score);
  const delta = last[last.length - 1] - last[0];
  if (delta <= -2 || (delta < 0 && last.every((s, i) => i === 0 || s <= last[i - 1]))) return "trending down";
  if (delta >= 2) return "trending up";
  return "steady";
}

/** Belonging signal: the last NO_HELP_WEEKS answered pulses said "Not really" to the help question (latest recent). */
export function noHelpStreak(pulses: Pulse[], employeeId: string, today: string): Pulse[] | null {
  const answered = pulsesOf(pulses, employeeId, today).filter((p) => p.help === true || p.help === false);
  const last = answered.slice(-PULSE.NO_HELP_WEEKS);
  if (last.length < PULSE.NO_HELP_WEEKS || !last.every((p) => p.help === false)) return null;
  if (diffDays(last[last.length - 1].week_start, today) > PULSE.RECENT_DAYS) return null;
  return last;
}
