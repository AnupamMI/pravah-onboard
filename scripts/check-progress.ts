// Prints each seeded joiner's progress, health and band from the CURRENT data source (live Supabase when the env is
// set, else the in-memory seed), computed exactly as the dashboards do: loadSnapshot (time travel included) →
// joinerSummary, plus the brief's scenarios (src/lib/seedCheck.ts). Never prints keys. Usage: npm run check:progress [-- --tasks emp_rohan]
import { readFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  const { getStore, loadSnapshot } = await import("../src/lib/server/store");
  const { joinerSummary } = await import("../src/lib/views");
  const { BAND_LABEL } = await import("../src/lib/health");
  const { EXPECTED_PROGRESS } = await import("../src/data/seed");
  const snap = await loadSnapshot(getStore());
  console.log(`source: ${snap.mode} · simulated today: ${snap.today}`);
  let ok = true;
  for (const [id, want] of Object.entries(EXPECTED_PROGRESS)) {
    const e = snap.employees.find((x) => x.id === id);
    if (!e) { console.log(`${id}: missing`); ok = false; continue; }
    const s = joinerSummary(snap, e);
    const match = s.progress === want;
    ok &&= match;
    console.log(`${e.name.padEnd(16)} progress ${String(s.progress).padStart(3)}% (brief ${want}%) ${match ? "✓" : "✗"} · health ${s.health.score} · ${BAND_LABEL[s.health.band]} · ${s.tasks.length} tasks`);
  }
  // The brief's scenarios and the 22 reference activities (src/lib/seedCheck.ts).
  const { briefChecks } = await import("../src/lib/seedCheck");
  const checks = briefChecks(snap.tasks, snap.feedback, snap.today);
  const failed = checks.filter((c) => !c.ok);
  console.log(`brief scenarios: ${checks.length - failed.length}/${checks.length} ✓${failed.map((c) => `\n  ✗ ${c.joiner}: ${c.label}`).join("")}`);
  ok &&= failed.length === 0;
  const i = process.argv.indexOf("--tasks");
  if (i > 0) {
    for (const t of snap.tasks.filter((x) => x.employee_id === process.argv[i + 1])) console.log(`  ${t.status.padEnd(22)} ${t.id.split("__")[1].padEnd(22)} due ${t.due_date} done ${t.completed_at ?? "—"} verified ${t.verified_by ?? "—"}`);
  }
  if (!ok) process.exitCode = 1;
}
main();
