// Applies supabase/migrations/*.sql (idempotent ALTERs) to DATABASE_URL without touching data.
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
  for (const f of readdirSync("supabase/migrations").filter((x) => x.endsWith(".sql")).sort()) {
    await client.query(readFileSync(`supabase/migrations/${f}`, "utf8"));
    console.log(`applied ${f}`);
  }
  await client.query("notify pgrst, 'reload schema'");
  await client.end();
}

main();
