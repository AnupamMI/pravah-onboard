// HR overview sentence (rules): every count and name comes from the same health data, so the sentence can't
// contradict itself ("3 of 5 on track" and then three names "needing attention").
import type { Health, Signal } from "./health";
import type { Employee } from "./types";

/** "A", "A and B", "A, B and C". */
export function listText(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** What an on-track joiner still has open, as "has …" (from their biggest signal). */
const OPEN_ITEM: Record<string, string> = {
  manager_feedback: "a pending manager note",
  mandatory_overdue: "overdue compliance training",
  behind: "a plan running behind schedule",
  survey: "a low survey rating",
  milestone: "an unprepared milestone",
  other_overdue: "overdue tasks",
  expectations: "a role-expectations gap",
  pulse: "a low weekly pulse",
  belonging: "no one to ask for help yet",
};
const openItem = (s: Signal) => OPEN_ITEM[s.key] ?? `a warning signal (${s.label.toLowerCase()})`;

/** A big signal on an on-track joiner: the same threshold "Who needs attention" uses. */
export const ATTENTION_POINTS = -10;

export interface Overview {
  total: number;
  onTrack: number;
  watch: string[];
  support: string[];
  /** On track, but with one signal worth ≥ 10 points: first name + what's open. */
  flagged: { name: string; item: string }[];
  text: string;
}

export function healthOverview(items: { joiner: Employee; health: Health }[]): Overview {
  const first = (e: Employee) => e.name.split(" ")[0];
  const worst = [...items].sort((a, b) => a.health.score - b.health.score);
  const total = items.length;
  const onTrack = items.filter((i) => i.health.band === "on_track").length;
  const support = worst.filter((i) => i.health.band === "needs_support").map((i) => first(i.joiner));
  const watch = worst.filter((i) => i.health.band === "watch").map((i) => first(i.joiner));
  const flagged = worst
    .filter((i) => i.health.band === "on_track")
    .map((i) => ({ i, top: i.health.signals.find((s) => s.points <= ATTENTION_POINTS && s.key !== "floor") }))
    .filter((x) => x.top)
    .map(({ i, top }) => ({ name: first(i.joiner), item: openItem(top!) }));

  if (!total) return { total, onTrack, watch, support, flagged, text: "No joiners yet." };
  const lead = onTrack === total ? (total === 1 ? "The 1 joiner is on track." : `All ${total} joiners are on track.`) : `${onTrack} of ${total} joiner${total === 1 ? "" : "s"} ${onTrack === 1 ? "is" : "are"} on track.`;
  const bands = [
    support.length ? `${listText(support)} need${support.length === 1 ? "s" : ""} support` : "",
    watch.length ? `${listText(watch)} ${watch.length === 1 ? "is" : "are"} on watch` : "",
  ].filter(Boolean);
  const flags = flagged.map((f) => `${f.name} is on track but has ${f.item}`);
  const rest = [bands.join(" and "), flags.join("; ")].filter(Boolean).join("; ");
  return { total, onTrack, watch, support, flagged, text: rest ? `${lead} ${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : lead };
}
