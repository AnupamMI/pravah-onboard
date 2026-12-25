-- Round 2: anonymous triage, weekly pulse, AI usage + cache, Realtime ping for HR's anonymous queue.
-- Idempotent, non-destructive (db:reset applies supabase/schema.sql, which has all of this too).
alter table anon_questions drop constraint if exists anon_questions_status_check;
alter table anon_questions add constraint anon_questions_status_check check (status in ('ai_answered', 'pending', 'answered', 'hidden', 'held'));
alter table anon_questions add column if not exists triage text;
alter table anon_questions add column if not exists triage_reason text;
alter table anon_questions add column if not exists triage_source text;
alter table anon_questions add column if not exists answered_from text;
alter table anon_questions add column if not exists draft_reply text;
alter table anon_questions add column if not exists me_too int not null default 1;
alter table anon_questions add column if not exists topic text;
alter table anon_questions add column if not exists board_queue text[] not null default '{}';

-- Realtime for HR's queue WITHOUT exposing the rows: a statement-level trigger broadcasts a content-free "changed"
-- ping on the public topic 'anon-questions'; HR's browser then refetches /api/questions (HR only). Rows stay
-- unreadable with the anon key.
create or replace function anon_questions_ping() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(jsonb_build_object('op', tg_op), 'changed', 'anon-questions', false);
  return null;
exception when others then
  return null; -- Realtime unavailable: the HR view still loads on its own
end $$;
drop trigger if exists anon_questions_ping on anon_questions;
create trigger anon_questions_ping after insert or update or delete on anon_questions
  for each statement execute function anon_questions_ping();

-- Weekly pulse: one per joiner per week. Personal (not anonymous): it feeds health and the manager's view.
create table if not exists pulses (
  id text primary key default gen_random_uuid()::text,
  employee_id text not null references employees(id) on delete cascade,
  week_start date not null,         -- Monday of the simulated week
  score int not null check (score between 1 and 5),
  blocker text check (char_length(blocker) <= 300),
  created_at date not null,         -- simulated day (time travel)
  unique (employee_id, week_start)
);

alter table pulses enable row level security;
drop policy if exists pulses_read on pulses;
create policy pulses_read on pulses for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on pulses from anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'pulses') then
    alter publication supabase_realtime add table pulses;
  end if;
end $$;

create table if not exists ai_usage (
  id text primary key,              -- '<day>|<key>'
  day date not null,
  key text not null,
  calls int not null default 0,
  cache_hits int not null default 0,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  fallbacks int not null default 0
);
create or replace function ai_usage_bump(p_day date, p_key text, p_calls int, p_hits int, p_in int, p_out int, p_fallbacks int)
returns void language sql as $$
  insert into ai_usage (id, day, key, calls, cache_hits, tokens_in, tokens_out, fallbacks)
  values (p_day::text || '|' || p_key, p_day, p_key, p_calls, p_hits, p_in, p_out, p_fallbacks)
  on conflict (id) do update set calls = ai_usage.calls + excluded.calls, cache_hits = ai_usage.cache_hits + excluded.cache_hits,
    tokens_in = ai_usage.tokens_in + excluded.tokens_in, tokens_out = ai_usage.tokens_out + excluded.tokens_out,
    fallbacks = ai_usage.fallbacks + excluded.fallbacks;
$$;
revoke all on function ai_usage_bump(date, text, int, int, int, int, int) from public, anon, authenticated;
create table if not exists ai_cache (
  id text primary key,              -- feature:hash
  feature text not null,
  value jsonb not null,
  expires_at timestamptz,           -- null = until the inputs change (the key holds their versions)
  created_at timestamptz not null default now()
);

alter table ai_usage enable row level security;
alter table ai_cache enable row level security;
revoke all on ai_usage from anon, authenticated;
revoke all on ai_cache from anon, authenticated;
