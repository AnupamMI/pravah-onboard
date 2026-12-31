// Fictional earlier cohort (demo data): 60 past AceVector joiners — NOT the five current joiners — with their onboarding
// record and outcomes, used to learn what worked (src/lib/pastCohort.ts). Deterministic (a fixed-seed generator), so
// tests and the demo are stable. Also stored in the past_cohort table (migration 027) for transparency.
// FAIRNESS: only onboarding behaviour and outcomes are stored — no age, gender, college, location or any other personal
// attribute. The name is there only so a mentor can be introduced; it is never used in any calculation.

export const PAST_COHORT_LABEL = "Fictional earlier cohort (demo data)";

export interface PastJoiner {
  id: string;
  name: string;
  department: string;
  designation: string;
  joined_on: string;
  years_in_role: number;
  mentor_opt_in: boolean;
  // ---- onboarding record
  shadow_done_day: number | null;
  shadowing_days: number;
  buddy_calls_m1: number;
  manager_calls_m1: number;
  job_check_first_try: boolean;
  check_score: number;
  posh_done_day: number;
  kra_day: number | null;
  mandatory_done_by_d30: boolean;
  // ---- outcomes
  days_to_go_live: number;
  review_rating: number;
  survey30: number;
  survey90: number;
  retained_12m: boolean;
}

/** The only columns the learning reads (no personal attributes exist to read). */
export const BEHAVIOUR_FIELDS = ["shadow_done_day", "shadowing_days", "buddy_calls_m1", "manager_calls_m1", "job_check_first_try", "check_score", "posh_done_day", "kra_day", "mandatory_done_by_d30"] as const;
export const OUTCOME_FIELDS = ["days_to_go_live", "review_rating", "survey30", "survey90", "retained_12m"] as const;

const ROLES: [department: string, designation: string, count: number][] = [
  ["Technology", "Software Engineer", 6],
  ["Technology", "Product Engineer", 6],
  ["HR", "Talent Acquisition Associate", 6],
  ["HR", "People Operations Associate", 6],
  ["Customer Success", "CS Associate", 12],
  ["Product", "Associate Product Manager", 6],
  ["Product", "Product Manager", 6],
  ["Operations", "Operations Associate", 12],
];
const FIRST = ["Aditi", "Nikhil", "Sana", "Varun", "Ritika", "Farhan", "Anjali", "Siddharth", "Divya", "Harsh", "Lavanya", "Manav", "Nandini", "Omkar", "Pallavi", "Rajat", "Sakshi", "Tejas", "Uma", "Yash", "Zoya", "Gaurav", "Bhavna", "Chirag", "Esha", "Hemant", "Ira", "Jatin", "Kriti", "Mohit"];
const LAST = ["Agarwal", "Bhatt", "Chopra", "Dutta", "Fernandes", "Ghosh", "Hegde", "Jain", "Lal", "Naidu", "Pillai", "Qureshi", "Saxena", "Thakur", "Upadhyay", "Vora", "Wadhwa", "Bose", "Sethi", "Krishnan"];

/** mulberry32: a small fixed-seed generator. */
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

function build(): PastJoiner[] {
  const r = rng(20261231);
  const pick = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const out: PastJoiner[] = [];
  let i = 0;
  for (const [department, designation, count] of ROLES)
    for (let k = 0; k < count; k++, i++) {
      // Behaviours first…
      const shadowEarly = r() < 0.55;
      const shadow_done_day = shadowEarly ? pick(18, 25) : r() < 0.7 ? pick(27, 40) : null;
      const buddy_calls_m1 = r() < 0.55 ? pick(2, 4) : pick(0, 1);
      const manager_calls_m1 = r() < 0.5 ? pick(3, 5) : pick(1, 2);
      const job_check_first_try = r() < 0.6;
      const posh_done_day = r() < 0.65 ? pick(2, 7) : pick(9, 20);
      const kra_day = r() < 0.6 ? pick(12, 16) : r() < 0.7 ? pick(18, 30) : null;
      const mandatory_done_by_d30 = r() < 0.7;
      const habits = [shadow_done_day !== null && shadow_done_day <= 25, buddy_calls_m1 >= 2, manager_calls_m1 >= 3, job_check_first_try, posh_done_day <= 7, kra_day !== null && kra_day <= 16].filter(Boolean).length;
      // …then outcomes that tend to follow them (fictional: the pattern finder has something real to find).
      // Early shadowing carries extra weight (in this fictional data), so the role-shadowing pattern is visible.
      const good = r() < Math.min(0.95, 0.06 + 0.12 * habits + (shadow_done_day !== null && shadow_done_day <= 25 ? 0.22 : 0));
      const review_rating = good ? pick(4, 5) : pick(2, 3);
      out.push({
        id: `pc_${String(i + 1).padStart(2, "0")}`,
        name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length]}`,
        department,
        designation,
        joined_on: `${2024 + (i % 2)}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + ((i * 3) % 27)).padStart(2, "0")}`,
        years_in_role: Math.round((0.8 + r() * 2) * 10) / 10,
        mentor_opt_in: r() < 0.55,
        shadow_done_day,
        shadowing_days: shadow_done_day === null ? pick(0, 3) : pick(5, 10),
        buddy_calls_m1,
        manager_calls_m1,
        job_check_first_try,
        check_score: job_check_first_try ? pick(80, 100) : pick(60, 85),
        posh_done_day,
        kra_day,
        mandatory_done_by_d30,
        days_to_go_live: good ? pick(26, 31) : pick(33, 45),
        review_rating,
        survey30: good ? pick(4, 5) : pick(2, 4),
        survey90: good ? pick(4, 5) : pick(2, 3),
        retained_12m: good ? r() < 0.95 : r() < 0.55,
      });
    }
  return out;
}

export const PAST_COHORT: PastJoiner[] = build();
