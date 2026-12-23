// Dev diagnostic: shows Realtime publication membership, RLS and anon grants. Never prints DATABASE_URL.
import { readFileSync } from "node:fs";
import { Client } from "pg";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (label: string, sql: string) => console.log(label, (await c.query(sql)).rows);
  await q("publications:", "select pubname, puballtables from pg_publication");
  await q("realtime tables:", "select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1");
  await q("anon grants on tasks:", "select privilege_type from information_schema.role_table_grants where table_name = 'tasks' and grantee = 'anon' order by 1");
  await q("policies on tasks:", "select policyname, roles, cmd from pg_policies where tablename = 'tasks'");
  await c.end();
}

main();
