// The Week-4 CEO session and the anonymous questions the cohort sent in before it (fictional, demo data).
// Questions carry no person: only the text, the session and the day.
export const CEO_SESSION = { id: "ceo_2027_01_07", date: "2027-01-07", title: "Week-4 Cohort: CEO & Unscripted", host: "the CEO" } as const;

export interface CohortQuestion {
  id: string;
  session_id: string;
  question: string;
  on_date: string;
  created_at: string;
}

const Q = [
  "What does a typical career path look like for someone in my role over the next two years?",
  "How do promotions work here, and how often are they reviewed?",
  "Are there budgets for courses or certifications to grow my skills?",
  "Can we move between teams after a year if our interests change?",
  "What is the biggest bet on the product roadmap for 2027?",
  "Which new features are customers asking for the most right now?",
  "How do you decide what goes on the roadmap versus what waits?",
  "How will the hybrid work policy evolve as the company grows?",
  "What do you want the culture to feel like when we are twice the size?",
];
export const COHORT_QUESTIONS: CohortQuestion[] = Q.map((question, i) => ({
  id: `cq_seed_${i + 1}`,
  session_id: CEO_SESSION.id,
  question,
  on_date: `2026-12-${String(18 + (i % 5)).padStart(2, "0")}`,
  created_at: `2026-12-${String(18 + (i % 5)).padStart(2, "0")}T10:00:00.000Z`,
}));
