// Applies supabase/migrations/*.sql (idempotent ALTERs), or only those named by prefix, to DATABASE_URL without
// touching data.
// Never prints the connection string.
import { readdirSync, readFileSync } from "node:fs";
import { Client } from "pg";

function loadEnv() {
  try {
    for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no .env.local */
  }
}

async function main() {
  loadEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("DATABASE_URL is empty. Paste the files in supabase/migrations into the Supabase SQL Editor.");
    return;
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  try {
    await client.connect();
  } catch (e) {
    console.error(`Could not connect: ${(e as Error).message.replace(url, "<DATABASE_URL>")}`);
    process.exit(1);
  }
  // Optional: only the migrations named by prefix (`npm run db:migrate -- 030`). A full replay re-runs 005, whose
  // narrower tasks_verify_check (widened in 025) fails once rows use 'joiner_confirm'; apply new migrations by name.
  const only = process.argv.slice(2);
  const files = readdirSync("supabase/migrations")
    .filter((x) => x.endsWith(".sql") && (!only.length || only.some((o) => x.startsWith(o))))
    .sort();
  if (only.length && !files.length) {
    console.error(`No migration matches ${only.join(", ")}.`);
    process.exit(1);
  }
  for (const f of files) {
    await client.query(readFileSync(`supabase/migrations/${f}`, "utf8"));
    console.log(`applied ${f}`);
  }
  await client.query("notify pgrst, 'reload schema'");
  await client.end();
}

main();
