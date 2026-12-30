// A throwaway Postgres for tests (PGlite: real Postgres compiled to WebAssembly, in memory). Never a live database.
// It plays the Supabase parts the schema needs — the anon / authenticated / service_role roles, auth.uid() from a
// setting, and a no-op realtime.send — then loads supabase/schema.sql and supabase/seed.sql exactly as db:reset does.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const SUPABASE_STUBS = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists realtime;
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql as $$ select $$;
create schema if not exists auth;
-- Supabase's auth.uid(): the signed-in user's id from the request's JWT claims (here: a setting the test sets).
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, realtime to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
`;

export async function testDb(files: string[] = ["supabase/schema.sql", "supabase/seed.sql"]): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUBS);
  for (const f of files) await db.exec(readFileSync(f, "utf8"));
  return db;
}
