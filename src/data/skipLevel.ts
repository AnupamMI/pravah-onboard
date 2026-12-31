// Fictional org chart above the hiring managers (demo data): who holds each manager's joiners' skip-level
// conversation (Day 45). Managers have no manager_id in the seed, so the next level up is listed here.
// Kavya Rao (Head of Product) stands in for the leadership team in this demo.
export const SKIP_LEVEL: Record<string, string> = {
  emp_neha: "emp_rahul", // Product Engineering Lead → Engineering Manager
  emp_rahul: "emp_kavya",
  emp_ananya: "emp_kavya",
  emp_vikram: "emp_kavya",
};
export const SKIP_LEVEL_NOTE = "Fictional org chart (demo data): Kavya Rao stands in for the leadership team.";

/** The joiner's skip-level manager (their manager's manager), or null. */
export const skipLevelOf = (joiner: { manager_id: string | null }): string | null => (joiner.manager_id ? (SKIP_LEVEL[joiner.manager_id] ?? null) : null);
