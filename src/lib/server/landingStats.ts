// The landing page's three "Pravah learns" numbers, from the same data as HR › AI Control Room › How the agents learn:
// the fictional earlier cohort's history plus the live reward events (strategyStats; if the events can't be read, the
// history alone, so the landing page never fails because of it). Rules only, no LLM.
import "server-only";
import { PAST_COHORT } from "@/data/pastCohort";
import { ARM_LABEL, MIN_CASES } from "@/lib/learning";
import { MIN_GROUP } from "@/lib/pastCohort";
import { strategyStats } from "./learning";
import { getStore, type Store } from "./store";

export async function landingStats(store: Store = getStore()) {
  // The headline decision: what to do for a joiner at risk. Its favourite strategy and how often it worked.
  const d = (await strategyStats(store)).at_risk;
  const fav = d.arms.find((a) => a.arm === d.favourite)!;
  return {
    strategy: { label: ARM_LABEL[fav.arm], rate: fav.rate, n: fav.n },
    pastJoiners: PAST_COHORT.length,
    // The small-sample guard: strategies need this many cases, past-joiner patterns this many people per group.
    minCases: Math.max(MIN_CASES, MIN_GROUP),
  };
}
