// Writes supabase/seed.sql from src/data/seed.ts, so the SQL seed and the in-memory store never drift.
import { writeFileSync } from "node:fs";
import { buildSeed } from "../src/data/seed";
import { seedSql } from "../src/data/seedSql";

const s = buildSeed();
const sql = seedSql(s);
writeFileSync(new URL("../supabase/seed.sql", import.meta.url), sql);
console.log(`seed.sql written: ${s.employees.length} employees, ${s.activities.length} activities, ${s.tasks.length} tasks`);

// Migrations 004 (Product journey) and 006 (verification data) were generated from this seed once and are applied
// history now: they stay as committed. Later plan changes ship as their own migration (e.g. 025_reference_plan.sql).
