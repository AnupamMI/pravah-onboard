// "Who needs attention and why": rules turn health signals into 1–2 concrete actions per joiner.
// Step 4 lets the LLM reword these; the choice of who and what stays rule-based.
import type { Health, Signal } from "./health";
import type { Employee } from "./types";

const ACTION: Record<string, (name: string, s: Signal) => string> = {
  mandatory_overdue: (n, s) => `Book 30 minutes this week for ${n} to finish compliance training (${s.detail.split("worst: ")[1] ?? s.detail}).`,
  behind: (n) => `Review ${n}'s plan in your next 1:1 and pick the two tasks that matter most.`,
  survey: (n) => `Read ${n}'s survey and have a short check-in — ask what was confusing.`,
  manager_feedback: (n) => `Write your manager note for ${n} (takes 2 minutes, below).`,
  milestone: (n, s) => `Prepare ${n}'s milestone: ${s.detail}.`,
  other_overdue: (n) => `Unblock ${n}'s overdue tasks — check whether they're waiting on someone else.`,
};

export interface Attention {
  joiner: Employee;
  health: Health;
  reason: string;
  actions: string[];
}

/** Joiners not on track (or with any signal worth ≥ 10 points), worst first, with up to two actions each. */
export function whoNeedsAttention(items: { joiner: Employee; health: Health }[]): Attention[] {
  return items
    .filter((i) => i.health.band !== "on_track" || i.health.signals.some((s) => s.points <= -10))
    .sort((a, b) => a.health.score - b.health.score)
    .map(({ joiner, health }) => {
      const first = joiner.name.split(" ")[0];
      const top = health.signals.filter((s) => s.points < 0).slice(0, 2); // the floor line is not a reason
      return {
        joiner,
        health,
        reason: top.map((s) => `${s.label.toLowerCase()} (${s.detail})`).join("; "),
        actions: top.map((s) => ACTION[s.key]?.(first, s)).filter(Boolean) as string[],
      };
    });
}
