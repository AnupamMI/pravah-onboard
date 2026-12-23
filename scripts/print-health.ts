// Dev helper: prints progress + health for every seeded joiner at the demo date (or a date passed as argv[2]).
import { buildSeed, DEMO_TODAY } from "../src/data/seed";
import { computeHealth } from "../src/lib/health";
import { progress } from "../src/lib/rules";

const s = buildSeed();
const today = process.argv[2] ?? DEMO_TODAY;
for (const e of s.employees.filter((x) => x.role === "joiner")) {
  const tasks = s.tasks.filter((t) => t.employee_id === e.id);
  const h = computeHealth(e, tasks, s.feedback, today);
  console.log(`${e.name.padEnd(16)} progress ${progress(tasks)}%  health ${h.score} ${h.band}  ${h.signals.map((x) => `${x.key}:${x.points}`).join(" ")}`);
}
