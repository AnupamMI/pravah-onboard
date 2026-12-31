// Fictional earlier cohort (demo data), part 2: what Pravah tried with those 60 past joiners and whether it worked —
// the starting history for outcome learning (src/lib/learning.ts). Deterministic (its own fixed seed, so the cohort
// in src/data/pastCohort.ts is untouched). No personal attributes: a case is (past joiner id, decision, strategy,
// result) only.
//   at_risk        one check-in per past joiner at their first warning sign (a low pulse or late work): buddy
//                  check-in, manager 1:1 or refresher / mentor shadowing, and whether their next pulse went up (+1) or
//                  not (−1). The cohort's own record has no field for this, so it is fictional too, tuned (fixed
//                  seed) so today's choice — a buddy check-in — is the learned favourite.
//   reminder_*     two reminders per past joiner (one varied the send time, one the tone), and whether each was
//                  acted on within 3 working days.
//   welcome_email  one per past joiner: short or detailed, and whether they were ready on Day 1.
import { PAST_COHORT } from "./pastCohort";

export interface PastCase {
  cohort_id: string;
  decision: "at_risk" | "reminder_time" | "reminder_tone" | "welcome_email";
  arm: string;
  reward: 1 | -1;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function build(): PastCase[] {
  const out: PastCase[] = [];
  const ri = rng(4242);
  const AT_RISK: Record<string, number> = { buddy_checkin: 0.75, manager_1on1: 0.45, refresher_shadowing: 0.35 };
  const arms = Object.keys(AT_RISK);
  for (const p of PAST_COHORT) {
    const arm = arms[Math.floor(ri() * arms.length)];
    out.push({ cohort_id: p.id, decision: "at_risk", arm, reward: ri() < AT_RISK[arm] ? 1 : -1 });
  }
  // Reminders and welcome emails (fictional rates: morning 78% vs afternoon 42%; friendly 78% vs firm 42%;
  // detailed 75% vs short 45% — so the learned favourites are what the agents do today).
  const r = rng(90210);
  const RATE: Record<string, number> = { morning: 0.78, afternoon: 0.42, friendly: 0.78, firm: 0.42, detailed: 0.75, short: 0.45 };
  for (const p of PAST_COHORT) {
    const time = r() < 0.5 ? "morning" : "afternoon";
    const tone = r() < 0.5 ? "friendly" : "firm";
    // Two reminders per past joiner: one varied the send time, one the tone (each acted on, or not).
    out.push({ cohort_id: p.id, decision: "reminder_time", arm: time, reward: r() < RATE[time] ? 1 : -1 });
    out.push({ cohort_id: p.id, decision: "reminder_tone", arm: tone, reward: r() < RATE[tone] ? 1 : -1 });
    const email = r() < 0.5 ? "short" : "detailed";
    out.push({ cohort_id: p.id, decision: "welcome_email", arm: email, reward: r() < RATE[email] ? 1 : -1 });
  }
  return out;
}

export const PAST_CASES: PastCase[] = build();
