// Applies supabase/schema.sql then supabase/seed.sql to DATABASE_URL. Never prints the connection string.
import { readFileSync } from "node:fs";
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
    console.log("DATABASE_URL is empty. Paste supabase/schema.sql, then supabase/seed.sql, into the Supabase SQL Editor.");
    return;
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  try {
    await client.connect();
  } catch (e) {
    const msg = (e as Error).message.replace(url, "<DATABASE_URL>");
    console.error(`Could not connect: ${msg}\nIf the password has special characters (@ # / ? %), percent-encode them in DATABASE_URL.`);
    process.exit(1);
  }
  for (const file of ["supabase/schema.sql", "supabase/seed.sql"]) {
    await client.query(readFileSync(file, "utf8"));
    console.log(`applied ${file}`);
  }
  const { rows } = await client.query("select (select count(*) from tasks) as tasks, (select today::text from app_clock) as today");
  console.log(`done: ${rows[0].tasks} tasks, simulated today = ${rows[0].today}`);
  await client.end();
}

main();
