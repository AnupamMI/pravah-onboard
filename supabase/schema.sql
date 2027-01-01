-- Pravah Onboard schema. Safe to re-run: drops and recreates every demo table, except quiz_cache, scenario_bank,
-- ai_cache, ai_usage and ai_calls (below: LLM output, real quota use and the AI audit survive a demo reset).
-- Writes happen only in server routes with the secret key; the browser (anon / publishable key) can only SELECT.

drop table if exists hrms_events, cohort_questions, ai_briefs, reward_events, learning_plans, ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents, arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages, events, nudges, feedback, tasks, template_activities,
  journey_templates, documents, employees, app_clock cascade;

create table employees (
  id text primary key,
  name text not null,
  department text not null,
  designation text not null,
  manager_id text references employees(id),
  buddy_id text references employees(id),
  joining_date date,
  role text not null check (role in ('joiner', 'manager', 'buddy', 'hr')),
  email text not null,
  demo_added boolean not null default false -- added through the HR form; removable
);

create table journey_templates (
  id text primary key,
  name text not null,
  match_rules jsonb not null default '{}'::jsonb, -- {"department": "...", "designation": "..."}; {} = matches all
  is_default boolean not null default false
);

create table template_activities (
  id text primary key,
  template_id text not null references journey_templates(id) on delete cascade,
  seq int not null,
  phase text not null check (phase in ('pre', 'onboarding', 'post')),
  title text not null,
  what_to_expect text not null default '',
  owner_role text not null check (owner_role in ('joiner', 'manager', 'buddy', 'hr', 'it')),
  start_day int not null,
  end_day int not null,
  resources jsonb not null default '[]'::jsonb,
  mandatory boolean not null default false,
  tags text[] not null default '{}',
  -- evidence needed to complete it (src/lib/verification.ts)
  verify text not null default 'none' check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify', 'joiner_confirm'))
);

create table tasks (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  activity_id text references template_activities(id) on delete set null,
  title text not null,
  phase text not null check (phase in ('pre', 'onboarding', 'post')),
  owner_role text not null check (owner_role in ('joiner', 'manager', 'buddy', 'hr', 'it')),
  owner_id text references employees(id),
  mandatory boolean not null default false,
  tags text[] not null default '{}',
  start_date date not null,
  due_date date not null,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'awaiting_verification', 'completed')),
  completed_at timestamptz,
  updated_by text,
  origin text not null default 'template' check (origin in ('template', 'agent_plan_change')),
  adapted_note text,                -- why the Journey agent changed this task (shown as a tooltip)
  adapted_on date,                  -- simulated date of the plan change (time travel)
  adapted_prev jsonb,               -- {start_date, due_date} before a reschedule
  verify text not null default 'none' check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify', 'joiner_confirm')),
  verified_by text,                 -- 'quiz' | 'seed' | 'survey' | employee id; null on a completed task = self-reported
  verified_at timestamptz,
  opened_docs text[] not null default '{}', -- linked documents the joiner has opened
  opened_at timestamptz,
  time_spent_s int not null default 0,
  read_progress jsonb not null default '{}', -- reading gate: { doc_id: { s: seconds read, end: scrolled to the end } }
  talk_prompts text[],              -- after a passed knowledge check: 3 questions for the manager's next 1:1
  talk_source text check (talk_source in ('llm', 'template')),
  discussed_by text references employees(id) on delete set null, -- the manager ticked "Discussed" (extra evidence)
  discussed_at timestamptz
);
create index tasks_employee_idx on tasks(employee_id);

create table feedback (
  id text primary key default gen_random_uuid()::text,
  employee_id text not null references employees(id) on delete cascade,
  author_id text not null references employees(id),
  kind text not null check (kind in ('manager_note', 'buddy_note', 'day30_survey', 'day90_survey',
                                     'expectations', 'success_measures', 'week1_checkin', 'day60_survey')),
  rating int check (rating between 1 and 5),
  text text not null default '',
  answers jsonb,                    -- structured check-in answers (expectations, Day-30, Week-1, Day-60)
  created_at timestamptz not null default now()
);

create table nudges (
  id text primary key default gen_random_uuid()::text,
  employee_id text not null references employees(id) on delete cascade,
  task_id text references tasks(id) on delete set null,
  agent text not null,
  kind text not null check (kind in ('reminder', 'escalation', 'plan_change')),
  recipient_role text not null,
  recipient_id text,                -- null when the recipient is the IT helpdesk queue
  reason text not null,             -- idempotency key part, e.g. 'overdue:emp_sneha' or 'compliance_escalation'
  summary text not null default '', -- one plain-English line, shown on the card and the agent board
  draft_text text not null,
  draft_source text not null default 'template' check (draft_source in ('template', 'llm', 'edited')),
  signals jsonb not null default '{}'::jsonb,
  proposed_changes jsonb,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'dismissed', 'sent')),
  run_id text,                      -- the agent run that last created or refreshed it
  decided_by text,
  decided_at timestamptz,
  decided_on date,                  -- simulated date of the decision (re-proposal cool-down)
  dismiss_reason text,
  created_on date,                  -- simulated date the proposal was made (time travel)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Idempotency: one open proposal per (employee, task, reason).
create unique index nudges_open_unique on nudges(employee_id, coalesce(task_id, ''), reason) where status = 'proposed';

create table agent_messages (
  id text primary key default gen_random_uuid()::text,
  run_id text not null,
  from_agent text not null,
  to_agent text not null,
  content jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table events (
  id text primary key default gen_random_uuid()::text,
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text not null,
  before jsonb,
  after jsonb,
  at timestamptz not null default now(),
  source text, -- browser tab id that caused the write (for the "Live" pulse in other tabs)
  on_date date -- simulated date (time travel hides later events)
);

create table documents (
  id text primary key,
  title text not null,
  kind text not null check (kind in ('policy', 'learning', 'joining_doc')),
  department text,
  owner text not null,
  body text not null,
  version int not null default 1,          -- generated quiz questions are cached per version
  approved boolean not null default true   -- only approved documents feed answers and knowledge checks
);

-- Knowledge-check attempts. Questions + correct answers live here and are NOT readable with the anon key
-- (no select policy below), so the browser can't see the answers; the snapshot carries scores only.
create table quiz_attempts (
  id text primary key default gen_random_uuid()::text,
  task_id text not null references tasks(id) on delete cascade,
  employee_id text not null references employees(id) on delete cascade,
  doc_ids text[] not null default '{}',
  questions jsonb not null,
  answers jsonb,
  score int,
  total int not null,
  passed boolean not null default false,
  acknowledged boolean not null default false,
  source text not null check (source in ('llm', 'bank')),
  duration_s int,                   -- real seconds from start to submit
  reflection text,                  -- optional one line, read by the Insight agent; never a pass/fail gate
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  on_date date not null,            -- simulated date (time travel)
  signals jsonb                     -- integrity signals {tab_switches, pastes, over_time}: recorded, never a gate
);
create index quiz_attempts_task_idx on quiz_attempts(task_id);

-- LLM-written question pools, one row per document version. KEPT across db:reset (created only if missing): a
-- pool belongs to a document version, so it stays valid, and re-generating hits LLM rate limits. `npm run quiz:warm`
-- fills it. To force new questions, bump documents.version or delete the row.
create table if not exists quiz_cache (
  id text primary key,              -- '<doc_id>@v<version>'
  doc_id text not null,
  version int not null,
  questions jsonb not null,
  model text,
  created_at timestamptz not null default now()
);

-- Scenario questions (src/lib/scenarios.ts): written ONCE by the AI (`npm run scenario:warm`), reviewed by HR on
-- /hr/ai. KEPT across db:reset (re-generating hits rate limits); seed.sql only resets the review state to the demo's
-- seed approval. Only status = 'approved' rows are ever shown to a joiner. Holds correct answers: no anon access.
create table if not exists scenario_bank (
  id text primary key,              -- '<doc_id>__s<set>_<n>'
  doc_id text not null,
  set_no int not null check (set_no between 1 and 5),
  situation text not null check (char_length(situation) <= 420),
  question text not null check (char_length(question) <= 200),
  options jsonb not null,           -- [{text, why}] × 4
  answer int not null check (answer between 0 and 3),
  status text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  review_source text check (review_source in ('person', 'seed')), -- 'seed' = approved by the demo setup, not by a person
  reviewed_by text,                 -- an employee id (no FK: the bank outlives db:reset)
  reviewed_at timestamptz,
  edited boolean not null default false,
  edited_by text,
  edited_at timestamptz,
  model text,
  created_at timestamptz not null default now()
);
create index if not exists scenario_bank_doc_idx on scenario_bank (doc_id, set_no);

-- "Ask HR anything, anonymously". Deliberately NO user id, email, session, tab or IP column: there is nothing to
-- link a question to a person. created_at is a simulated DAY (no time of day). department is null unless 3+
-- joiners share it. Safety questions (harassment, abuse, self-harm…) are never stored. RLS: no anon access at all
-- (unanswered questions stay on the server); answered ones reach browsers through /api/state as the public FAQ.
create table anon_questions (
  id text primary key default gen_random_uuid()::text,
  question text not null check (char_length(question) between 1 and 500),
  created_at date not null,
  department text,
  status text not null check (status in ('ai_answered', 'pending', 'answered', 'hidden', 'held')),
  reply text,
  replied_at date,
  -- Triage agent (src/lib/triage.ts): answered_by_docs | needs_hr | spam_or_abuse, why, and rules or llm.
  triage text,
  triage_reason text,
  triage_source text,
  answered_from text,               -- document title, when answered from the documents
  draft_reply text,                 -- AI draft for HR; nothing is public until HR approves a reply
  me_too int not null default 1,    -- similar questions merged into this one
  topic text,                       -- leave, pay, remote work… (rules), for anonymous topic counts
  board_queue text[] not null default '{}' -- triage decisions waiting for the next agent run's board (no text)
);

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
create trigger anon_questions_ping after insert or update or delete on anon_questions
  for each statement execute function anon_questions_ping();

-- Weekly pulse: one per joiner per week. Personal (not anonymous): it feeds health and the manager's view.
create table pulses (
  id text primary key default gen_random_uuid()::text,
  employee_id text not null references employees(id) on delete cascade,
  week_start date not null,         -- Monday of the simulated week
  score int not null check (score between 1 and 5),
  blocker text check (char_length(blocker) <= 300),
  help boolean,                     -- "did you have someone you could ask for help?" (null = skipped)
  created_at date not null,         -- simulated day (time travel)
  unique (employee_id, week_start)
);

-- Onboarding pods (id = employee id). Server only: opting out is private, so anon can't read this table at all;
-- /api/state carries active memberships only.
create table pod_members (
  id text primary key references employees(id) on delete cascade,
  employee_id text not null unique references employees(id) on delete cascade,
  pod_id text not null,
  opted_out boolean not null default false,
  assigned_by text
);

-- AI usage and cache. KEPT across db:reset. ai_usage: one row per real UTC day and key (feature, or
-- user:<id>:assistant for per-person limits); the daily budget reads it. ai_cache: cached answers, triage
-- classifications, review summaries and document fixes, with an expiry. Server only (no anon access).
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
-- Daily limits (per person, anonymous): take one if under the limit, atomically (migrations/018_limits.sql).
-- Returns the new count, or null when the limit was already reached (nothing is counted then).
create or replace function ai_usage_take(p_day date, p_key text, p_limit int)
returns int language plpgsql as $$
declare n int;
begin
  if p_limit <= 0 then return null; end if;
  insert into ai_usage (id, day, key, calls) values (p_day::text || '|' || p_key, p_day, p_key, 1)
  on conflict (id) do update set calls = ai_usage.calls + 1 where ai_usage.calls < p_limit
  returning calls into n;
  return n;
end $$;
revoke all on function ai_usage_take(date, text, int) from public, anon, authenticated;
create table if not exists ai_cache (
  id text primary key,              -- feature:hash
  feature text not null,
  value jsonb not null,
  expires_at timestamptz,           -- null = until the inputs change (the key holds their versions)
  created_at timestamptz not null default now()
);

create table app_clock (
  id int primary key default 1 check (id = 1),
  today date not null,
  updated_at timestamptz not null default now()
);

-- Append-only audit log: block UPDATE/DELETE even for the service role.
create or replace function events_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'events is append-only';
end $$;
create trigger events_no_update before update or delete on events for each row execute function events_append_only();

-- ---------------------------------------------------------------- Row Level Security
-- RLS on everywhere. anon may only read (needed for Realtime + browser reads of this fictional demo data).
-- No INSERT/UPDATE/DELETE policies exist for anon, so those are denied. The secret key bypasses RLS (server only).
-- quiz_attempts, quiz_cache and scenario_bank get RLS with NO policy at all: they hold correct answers, so anon can't even read them.
-- anon_questions likewise: unanswered questions are for HR only. pod_members too: opt-outs are private.
do $$
declare t text;
begin
  foreach t in array array['employees', 'journey_templates', 'template_activities', 'tasks', 'feedback', 'nudges',
                           'agent_messages', 'events', 'documents', 'app_clock', 'pulses'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to anon, authenticated using (true)', t || '_read', t);
    -- Defense in depth: also remove the table-level write grants Supabase gives anon by default.
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', t);
  end loop;
  foreach t in array array['quiz_attempts', 'quiz_cache', 'scenario_bank', 'anon_questions', 'ai_usage', 'ai_cache', 'pod_members'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- Realtime
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['tasks', 'feedback', 'nudges', 'events', 'agent_messages', 'app_clock', 'pulses'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ atomic writes (same as migrations/010_atomic_writes.sql)

-- Internal: apply a partial patch to one task (only the keys present in p_patch change).
create or replace function _task_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare r tasks;
begin
  r := jsonb_populate_record(null::tasks, p_patch);
  update tasks t set
    status       = case when p_patch ? 'status'       then r.status       else t.status end,
    completed_at = case when p_patch ? 'completed_at' then r.completed_at else t.completed_at end,
    updated_by   = case when p_patch ? 'updated_by'   then r.updated_by   else t.updated_by end,
    verified_by  = case when p_patch ? 'verified_by'  then r.verified_by  else t.verified_by end,
    verified_at  = case when p_patch ? 'verified_at'  then r.verified_at  else t.verified_at end,
    start_date   = case when p_patch ? 'start_date'   then r.start_date   else t.start_date end,
    due_date     = case when p_patch ? 'due_date'     then r.due_date     else t.due_date end,
    origin       = case when p_patch ? 'origin'       then r.origin       else t.origin end,
    adapted_note = case when p_patch ? 'adapted_note' then r.adapted_note else t.adapted_note end,
    adapted_on   = case when p_patch ? 'adapted_on'   then r.adapted_on   else t.adapted_on end,
    adapted_prev = case when p_patch ? 'adapted_prev' then r.adapted_prev else t.adapted_prev end
  where t.id = p_id;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
end $$;

-- Internal: append events rows (id and at come from the column defaults).
create or replace function _events_append(p_events jsonb) returns void language sql as $$
  insert into events (actor, action, entity, entity_id, before, after, source, on_date)
  select actor, action, entity, entity_id, before, after, source, on_date
  from jsonb_populate_recordset(null::events, p_events);
$$;

-- Internal: lock a task and check its status.
create or replace function _task_expect(p_id text, p_expected text) returns void language plpgsql as $$
declare cur text;
begin
  select status into cur from tasks where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: task %s is %s, expected %s', p_id, cur, p_expected);
  end if;
end $$;

-- 1. Task status change + its event.
create or replace function update_task_status(p_task_id text, p_expected_status text, p_patch jsonb, p_event jsonb)
returns void language plpgsql as $$
begin
  perform _task_expect(p_task_id, p_expected_status);
  perform _task_patch(p_task_id, p_patch);
  perform _events_append(jsonb_build_array(p_event));
end $$;

-- 2. Feedback row + its event; optionally "once per joiner" (check-ins), and the survey task it completes.
create or replace function add_feedback_atomic(
  p_feedback jsonb, p_event jsonb,
  p_once_until date default null,
  p_task_id text default null, p_task_expected text default null, p_task_patch jsonb default null, p_task_event jsonb default null
) returns void language plpgsql as $$
declare f feedback;
begin
  f := jsonb_populate_record(null::feedback, p_feedback);
  if p_once_until is not null then
    -- Serialise concurrent submissions for the same joiner + kind, then check none exists yet.
    perform pg_advisory_xact_lock(hashtext('feedback:' || f.employee_id || ':' || f.kind));
    if exists (select 1 from feedback where employee_id = f.employee_id and kind = f.kind and created_at::date <= p_once_until) then
      raise exception using errcode = 'P0409', message = 'conflict: already answered';
    end if;
  end if;
  insert into feedback (id, employee_id, author_id, kind, rating, text, answers, created_at)
  values (f.id, f.employee_id, f.author_id, f.kind, f.rating, coalesce(f.text, ''), f.answers, f.created_at);
  perform _events_append(jsonb_build_array(p_event));
  if p_task_id is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
    perform _events_append(jsonb_build_array(p_task_event));
  end if;
end $$;

-- 3. Approval decision: nudge status/draft + plan-change task inserts and moves + all their events.
--    p_task_updates: [{ "id": ..., "expected_status": ..., "patch": {...} }]
create or replace function decide_nudge(
  p_nudge_id text, p_expected_status text, p_patch jsonb,
  p_task_inserts jsonb default '[]'::jsonb, p_task_updates jsonb default '[]'::jsonb, p_events jsonb default '[]'::jsonb
) returns void language plpgsql as $$
declare cur text; n nudges; u jsonb;
begin
  select status into cur from nudges where id = p_nudge_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'proposal not found: ' || p_nudge_id; end if;
  if cur is distinct from p_expected_status then
    raise exception using errcode = 'P0409', message = format('conflict: proposal %s is %s, expected %s', p_nudge_id, cur, p_expected_status);
  end if;
  n := jsonb_populate_record(null::nudges, p_patch);
  update nudges t set
    status         = case when p_patch ? 'status'         then n.status         else t.status end,
    decided_by     = case when p_patch ? 'decided_by'     then n.decided_by     else t.decided_by end,
    decided_at     = case when p_patch ? 'decided_at'     then n.decided_at     else t.decided_at end,
    decided_on     = case when p_patch ? 'decided_on'     then n.decided_on     else t.decided_on end,
    dismiss_reason = case when p_patch ? 'dismiss_reason' then n.dismiss_reason else t.dismiss_reason end,
    draft_text     = case when p_patch ? 'draft_text'     then n.draft_text     else t.draft_text end,
    draft_source   = case when p_patch ? 'draft_source'   then n.draft_source   else t.draft_source end,
    updated_at     = case when p_patch ? 'updated_at'     then n.updated_at     else t.updated_at end
  where t.id = p_nudge_id;
  -- New tasks: every column comes from the row the server built (plan inserts are complete rows).
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: a planned task already exists';
end $$;

-- Server code only.
revoke all on function _task_patch(text, jsonb) from public, anon, authenticated;
revoke all on function _events_append(jsonb) from public, anon, authenticated;
revoke all on function _task_expect(text, text) from public, anon, authenticated;
revoke all on function update_task_status(text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function add_feedback_atomic(jsonb, jsonb, date, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function update_task_status(text, text, jsonb, jsonb) to service_role;
grant execute on function add_feedback_atomic(jsonb, jsonb, date, text, text, jsonb, jsonb) to service_role;
grant execute on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function _task_patch(text, jsonb) to service_role;
grant execute on function _events_append(jsonb) to service_role;
grant execute on function _task_expect(text, text) to service_role;

-- ------------------------------------------------------------------ atomic writes, part 2 (same as migrations/011_atomic_quiz_agents.sql)

-- _task_patch also covers the 1:1 prompt columns a passed knowledge check sets.
create or replace function _task_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare r tasks;
begin
  r := jsonb_populate_record(null::tasks, p_patch);
  update tasks t set
    status       = case when p_patch ? 'status'       then r.status       else t.status end,
    completed_at = case when p_patch ? 'completed_at' then r.completed_at else t.completed_at end,
    updated_by   = case when p_patch ? 'updated_by'   then r.updated_by   else t.updated_by end,
    verified_by  = case when p_patch ? 'verified_by'  then r.verified_by  else t.verified_by end,
    verified_at  = case when p_patch ? 'verified_at'  then r.verified_at  else t.verified_at end,
    start_date   = case when p_patch ? 'start_date'   then r.start_date   else t.start_date end,
    due_date     = case when p_patch ? 'due_date'     then r.due_date     else t.due_date end,
    origin       = case when p_patch ? 'origin'       then r.origin       else t.origin end,
    adapted_note = case when p_patch ? 'adapted_note' then r.adapted_note else t.adapted_note end,
    adapted_on   = case when p_patch ? 'adapted_on'   then r.adapted_on   else t.adapted_on end,
    adapted_prev = case when p_patch ? 'adapted_prev' then r.adapted_prev else t.adapted_prev end,
    talk_prompts = case when p_patch ? 'talk_prompts' then r.talk_prompts else t.talk_prompts end,
    talk_source  = case when p_patch ? 'talk_source'  then r.talk_source  else t.talk_source end,
    discussed_by = case when p_patch ? 'discussed_by' then r.discussed_by else t.discussed_by end,
    discussed_at = case when p_patch ? 'discussed_at' then r.discussed_at else t.discussed_at end
  where t.id = p_id;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
end $$;

-- Internal: apply a partial patch to one proposal (only the keys present change).
create or replace function _nudge_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare n nudges;
begin
  n := jsonb_populate_record(null::nudges, p_patch);
  update nudges t set
    status           = case when p_patch ? 'status'           then n.status           else t.status end,
    decided_by       = case when p_patch ? 'decided_by'       then n.decided_by       else t.decided_by end,
    decided_at       = case when p_patch ? 'decided_at'       then n.decided_at       else t.decided_at end,
    decided_on       = case when p_patch ? 'decided_on'       then n.decided_on       else t.decided_on end,
    dismiss_reason   = case when p_patch ? 'dismiss_reason'   then n.dismiss_reason   else t.dismiss_reason end,
    draft_text       = case when p_patch ? 'draft_text'       then n.draft_text       else t.draft_text end,
    draft_source     = case when p_patch ? 'draft_source'     then n.draft_source     else t.draft_source end,
    summary          = case when p_patch ? 'summary'          then n.summary          else t.summary end,
    recipient_role   = case when p_patch ? 'recipient_role'   then n.recipient_role   else t.recipient_role end,
    recipient_id     = case when p_patch ? 'recipient_id'     then n.recipient_id     else t.recipient_id end,
    signals          = case when p_patch ? 'signals'          then n.signals          else t.signals end,
    proposed_changes = case when p_patch ? 'proposed_changes' then n.proposed_changes else t.proposed_changes end,
    run_id           = case when p_patch ? 'run_id'           then n.run_id           else t.run_id end,
    updated_at       = case when p_patch ? 'updated_at'       then n.updated_at       else t.updated_at end
  where t.id = p_id;
end $$;

-- Internal: lock a proposal and check it is still open.
create or replace function _nudge_expect(p_id text, p_expected text) returns text language plpgsql as $$
declare cur text; src text;
begin
  select status, draft_source into cur, src from nudges where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'proposal not found: ' || p_id; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: proposal %s is %s, expected %s', p_id, cur, p_expected);
  end if;
  return src;
end $$;

-- 010's decide_nudge, now using the shared helpers (same behaviour).
create or replace function decide_nudge(
  p_nudge_id text, p_expected_status text, p_patch jsonb,
  p_task_inserts jsonb default '[]'::jsonb, p_task_updates jsonb default '[]'::jsonb, p_events jsonb default '[]'::jsonb
) returns void language plpgsql as $$
declare u jsonb;
begin
  perform _nudge_expect(p_nudge_id, p_expected_status);
  perform _nudge_patch(p_nudge_id, p_patch);
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: a planned task already exists';
end $$;

-- 4. Knowledge-check submission: grade the attempt (once), complete the task on a pass, log the attempt.
--    p_task_patch null = a fail (the task isn't touched). The attempt must not be submitted yet.
create or replace function submit_quiz_attempt(
  p_attempt_id text, p_attempt_patch jsonb, p_task_id text, p_task_expected text, p_task_patch jsonb, p_event jsonb
) returns void language plpgsql as $$
declare done timestamptz; a quiz_attempts;
begin
  select submitted_at into done from quiz_attempts where id = p_attempt_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'attempt not found: ' || p_attempt_id; end if;
  if done is not null then raise exception using errcode = 'P0409', message = 'conflict: attempt already submitted'; end if;
  a := jsonb_populate_record(null::quiz_attempts, p_attempt_patch);
  update quiz_attempts set answers = a.answers, score = a.score, passed = a.passed, acknowledged = a.acknowledged,
    duration_s = a.duration_s, submitted_at = a.submitted_at, signals = a.signals
  where id = p_attempt_id;
  if p_task_patch is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
  end if;
  perform _events_append(jsonb_build_array(p_event));
end $$;

-- 5. An agent run's results: close stale proposals, refresh changed ones, insert new ones, append the run's board
--    messages and its event. A proposal a person decided meanwhile, or a new one another run already opened → P0409
--    and nothing is written (the server re-plans from fresh data). A human-edited draft is never overwritten.
--    p_closes / p_updates: [{ "id": ..., "patch": {...} }]
create or replace function agent_write_run(
  p_closes jsonb, p_updates jsonb, p_inserts jsonb, p_messages jsonb, p_events jsonb
) returns void language plpgsql as $$
declare u jsonb; src text;
begin
  for u in select * from jsonb_array_elements(p_closes) loop
    perform _nudge_expect(u->>'id', 'proposed');
    perform _nudge_patch(u->>'id', u->'patch');
  end loop;
  for u in select * from jsonb_array_elements(p_updates) loop
    src := _nudge_expect(u->>'id', 'proposed');
    perform _nudge_patch(u->>'id', case when src = 'edited' then (u->'patch') - 'draft_text' - 'draft_source' else u->'patch' end);
  end loop;
  insert into nudges select * from jsonb_populate_recordset(null::nudges, p_inserts);
  insert into agent_messages (id, run_id, from_agent, to_agent, content, created_at)
  select id, run_id, from_agent, to_agent, content, created_at from jsonb_populate_recordset(null::agent_messages, p_messages);
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: an open proposal with the same key already exists';
end $$;

revoke all on function _nudge_patch(text, jsonb) from public, anon, authenticated;
revoke all on function _nudge_expect(text, text) from public, anon, authenticated;
revoke all on function submit_quiz_attempt(text, jsonb, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function agent_write_run(jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function _task_patch(text, jsonb) from public, anon, authenticated;
revoke all on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function _nudge_patch(text, jsonb) to service_role;
grant execute on function _nudge_expect(text, text) to service_role;
grant execute on function submit_quiz_attempt(text, jsonb, text, text, jsonb, jsonb) to service_role;
grant execute on function agent_write_run(jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function _task_patch(text, jsonb) to service_role;
grant execute on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) to service_role;

-- AI audit: one row per LLM call, cache hit, validation reject or fallback (src/lib/server/audit.ts). Idempotent.
-- Kept across db:reset (like ai_usage). No person id column on purpose: actor_role is a role only.
create table if not exists ai_calls (
  id text primary key,
  at timestamptz not null default now(),
  feature text not null check (feature in ('assistant', 'helpdesk', 'agent_run', 'agent_draft', 'quiz_gen', 'summary', 'insight',
                                           'attention', 'expectations', 'content_gaps', 'review_pack', 'scenario_gen')),
  model text,
  prompt_version text not null,
  latency_ms int not null default 0,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cache_hit boolean not null default false,
  outcome text not null check (outcome in ('ok', 'validated_reject', 'fallback', 'error')),
  reject_reason text,
  fallback_reason text,
  run_id text,
  actor_role text not null check (actor_role in ('joiner', 'manager', 'hr', 'system')),
  input_preview text check (input_preview is null or char_length(input_preview) <= 300),
  output_preview text check (output_preview is null or char_length(output_preview) <= 300)
);
-- The table is kept across resets: widen the feature list on an existing table too.
alter table ai_calls drop constraint if exists ai_calls_feature_check;
alter table ai_calls add constraint ai_calls_feature_check check (feature in ('assistant', 'helpdesk', 'agent_run', 'agent_draft', 'quiz_gen',
  'summary', 'insight', 'attention', 'expectations', 'content_gaps', 'review_pack', 'scenario_gen'));
create index if not exists ai_calls_at_idx on ai_calls (at desc);
create index if not exists ai_calls_run_idx on ai_calls (run_id) where run_id is not null;
alter table ai_calls enable row level security;
revoke all on ai_calls from anon, authenticated;

-- ------------------------------------------------------------------ exit flow (same as migrations/013_exits.sql)

-- Tasks an exit closes become 'not_needed' (kept read-only; the status before goes into exit_prev for an exact undo).
alter table tasks drop constraint if exists tasks_status_check;
alter table tasks add constraint tasks_status_check check (status in ('not_started', 'in_progress', 'awaiting_verification', 'completed', 'not_needed'));
alter table tasks drop constraint if exists tasks_origin_check;
alter table tasks add constraint tasks_origin_check check (origin in ('template', 'agent_plan_change', 'exit'));
alter table tasks add column if not exists closed_reason text check (closed_reason in ('not_joining', 'leaving'));
alter table tasks add column if not exists closed_on date;
alter table tasks add column if not exists exit_prev jsonb;

-- Exit follow-ups that change data on approval, and the Analyst's "what we can fix for future joiners".
alter table nudges drop constraint if exists nudges_kind_check;
alter table nudges add constraint nudges_kind_check check (kind in ('reminder', 'escalation', 'plan_change', 'exit_action', 'learning'));

-- One row per joiner. The note is for HR and the manager only: no anon read, and the snapshot strips it.
create table if not exists exits (
  id text primary key references employees(id) on delete cascade,
  employee_id text not null unique references employees(id) on delete cascade,
  kind text not null check (kind in ('not_joining', 'leaving')),
  reason text not null check (reason in ('offer_elsewhere', 'personal', 'relocation', 'compensation', 'other')),
  note text check (note is null or char_length(note) <= 300),
  last_day date,
  raised_by text not null,
  raised_on date not null,
  status text not null default 'active' check (status in ('active', 'withdrawn')),
  withdrawn_by text,
  withdrawn_on date,
  department text not null
);
alter table exits enable row level security;
revoke all on exits from anon, authenticated;

-- Anonymous exit survey: NO person id and no department, on purpose. signals = the leaver's onboarding signals as
-- computed by rules at submission (counts and flags only), so the Analyst can compare themes without knowing who.
create table if not exists exit_surveys (
  id text primary key,
  created_on date not null,
  answers jsonb not null,
  text text not null default '' check (char_length(text) <= 500),
  signals jsonb not null default '{}'::jsonb
);
alter table exit_surveys enable row level security;
revoke all on exit_surveys from anon, authenticated;

-- _task_patch also covers the exit columns.
create or replace function _task_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare r tasks;
begin
  r := jsonb_populate_record(null::tasks, p_patch);
  update tasks t set
    status        = case when p_patch ? 'status'        then r.status        else t.status end,
    completed_at  = case when p_patch ? 'completed_at'  then r.completed_at  else t.completed_at end,
    updated_by    = case when p_patch ? 'updated_by'    then r.updated_by    else t.updated_by end,
    verified_by   = case when p_patch ? 'verified_by'   then r.verified_by   else t.verified_by end,
    verified_at   = case when p_patch ? 'verified_at'   then r.verified_at   else t.verified_at end,
    start_date    = case when p_patch ? 'start_date'    then r.start_date    else t.start_date end,
    due_date      = case when p_patch ? 'due_date'      then r.due_date      else t.due_date end,
    origin        = case when p_patch ? 'origin'        then r.origin        else t.origin end,
    adapted_note  = case when p_patch ? 'adapted_note'  then r.adapted_note  else t.adapted_note end,
    adapted_on    = case when p_patch ? 'adapted_on'    then r.adapted_on    else t.adapted_on end,
    adapted_prev  = case when p_patch ? 'adapted_prev'  then r.adapted_prev  else t.adapted_prev end,
    talk_prompts  = case when p_patch ? 'talk_prompts'  then r.talk_prompts  else t.talk_prompts end,
    talk_source   = case when p_patch ? 'talk_source'   then r.talk_source   else t.talk_source end,
    discussed_by  = case when p_patch ? 'discussed_by'  then r.discussed_by  else t.discussed_by end,
    discussed_at  = case when p_patch ? 'discussed_at'  then r.discussed_at  else t.discussed_at end,
    closed_reason = case when p_patch ? 'closed_reason' then r.closed_reason else t.closed_reason end,
    closed_on     = case when p_patch ? 'closed_on'     then r.closed_on     else t.closed_on end,
    exit_prev     = case when p_patch ? 'exit_prev'     then r.exit_prev     else t.exit_prev end
  where t.id = p_id;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
end $$;

-- 6. Exit raised or withdrawn. p_expected: 'none' (no active exit) or 'active'. Task updates are checked like every
--    other atomic write; exit tasks are inserted (raise) or deleted (withdraw).
create or replace function exit_write(
  p_employee_id text, p_expected text, p_exit jsonb,
  p_task_updates jsonb default '[]'::jsonb, p_task_inserts jsonb default '[]'::jsonb, p_task_deletes jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb
) returns void language plpgsql as $$
declare cur text; u jsonb; x exits;
begin
  perform pg_advisory_xact_lock(hashtext('exit:' || p_employee_id));
  select case when status = 'active' then 'active' else 'none' end into cur from exits where id = p_employee_id for update;
  if cur is null then cur := 'none'; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: exit for %s is %s, expected %s', p_employee_id, cur, p_expected);
  end if;
  x := jsonb_populate_record(null::exits, p_exit);
  insert into exits (id, employee_id, kind, reason, note, last_day, raised_by, raised_on, status, withdrawn_by, withdrawn_on, department)
  values (x.id, x.employee_id, x.kind, x.reason, x.note, x.last_day, x.raised_by, x.raised_on, x.status, x.withdrawn_by, x.withdrawn_on, x.department)
  on conflict (id) do update set kind = excluded.kind, reason = excluded.reason, note = excluded.note, last_day = excluded.last_day,
    raised_by = excluded.raised_by, raised_on = excluded.raised_on, status = excluded.status, withdrawn_by = excluded.withdrawn_by,
    withdrawn_on = excluded.withdrawn_on, department = excluded.department;
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  delete from tasks where id in (select jsonb_array_elements_text(p_task_deletes)) and origin = 'exit';
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: an exit task already exists';
end $$;

-- 7. Anonymous exit survey + the joiner's optional survey task. The survey row has no person id column at all.
create or replace function submit_exit_survey(p_survey jsonb, p_task_id text, p_task_expected text, p_task_patch jsonb, p_event jsonb)
returns void language plpgsql as $$
declare s exit_surveys;
begin
  s := jsonb_populate_record(null::exit_surveys, p_survey);
  insert into exit_surveys (id, created_on, answers, text, signals) values (s.id, s.created_on, s.answers, coalesce(s.text, ''), coalesce(s.signals, '{}'::jsonb));
  if p_task_id is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
  end if;
  if p_event is not null then perform _events_append(jsonb_build_array(p_event)); end if;
end $$;

-- decide_nudge gains p_pod_release: an approved "release the pod seat" removes that pod membership in the same transaction.
drop function if exists decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb);
create or replace function decide_nudge(
  p_nudge_id text, p_expected_status text, p_patch jsonb,
  p_task_inserts jsonb default '[]'::jsonb, p_task_updates jsonb default '[]'::jsonb, p_events jsonb default '[]'::jsonb,
  p_pod_release text default null
) returns void language plpgsql as $$
declare u jsonb;
begin
  perform _nudge_expect(p_nudge_id, p_expected_status);
  perform _nudge_patch(p_nudge_id, p_patch);
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  if p_pod_release is not null then delete from pod_members where employee_id = p_pod_release; end if;
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: a planned task already exists';
end $$;

revoke all on function _task_patch(text, jsonb) from public, anon, authenticated;
revoke all on function exit_write(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function submit_exit_survey(jsonb, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function _task_patch(text, jsonb) to service_role;
grant execute on function exit_write(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function submit_exit_survey(jsonb, text, text, jsonb, jsonb) to service_role;
grant execute on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb, text) to service_role;

-- ------------------------------------------------------------------ scenario reviewer (same as migrations/014_scenario_review.sql)
alter table scenario_bank add column if not exists ai_review text check (ai_review in ('pass', 'fail'));
alter table scenario_bank add column if not exists ai_review_reason text check (ai_review_reason is null or char_length(ai_review_reason) <= 300);
alter table scenario_bank add column if not exists ai_reviewed_at timestamptz;
alter table scenario_bank add column if not exists ai_review_model text;

-- ------------------------------------------------------------------ arrival & relocation (same as migrations/015_arrival.sql)
create table if not exists relocations (
  id text primary key references employees(id) on delete cascade,
  employee_id text not null references employees(id) on delete cascade,
  current_city text not null check (char_length(current_city) between 2 and 60),
  relocating boolean not null,
  commute_minutes int check (commute_minutes is null or commute_minutes between 0 and 240),
  answered_at timestamptz not null default now(),
  check (id = employee_id)
);
create table if not exists arrival_checkins (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  day date not null,
  check_in text not null check (check_in ~ '^[0-2][0-9]:[0-5][0-9]$'),
  source text not null default 'simulated_hrms' check (source = 'simulated_hrms')
);
create index if not exists arrival_checkins_employee on arrival_checkins (employee_id, day);
alter table relocations enable row level security;
alter table arrival_checkins enable row level security;
revoke all on relocations, arrival_checkins from anon, authenticated;
grant all on relocations, arrival_checkins to service_role;
-- Nudges: a plan change may now add the buddy's accommodation call; arrival help is a reminder (kinds unchanged).

-- ------------------------------------------------------------------ document workflow (same as migrations/016_documents.sql)
-- Document workflow (idempotent). Three server-only tables — no anon / authenticated access at all, so a browser can
-- never read them directly; the server routes apply the rules (letters: the joiner sees their own, HR all, a manager
-- none). Each write is ONE transaction with its events row (P0409 → HTTP 409 when the row changed since it was read).
--   issued_documents   relieving / experience letters as issued: frozen text, reference number, HMAC verification code
--   policy_versions    a policy re-published as v2, v3… (v1 is the document as seeded); joiners re-acknowledge
--   prejoin_documents  pre-joining documents: STATUS ONLY (submitted / HR checked the original) — no files, no numbers

create table if not exists issued_documents (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  type text not null check (type in ('relieving_letter', 'experience_letter')),
  ref_no text not null unique,
  verification_code text not null unique,
  title text not null,
  body text not null check (char_length(body) between 20 and 4000),
  issued_at timestamptz not null,
  issued_by text not null,
  issuer text not null,
  signer text not null,
  check (id = employee_id || '__' || type)
);

create table if not exists policy_versions (
  id text primary key,
  doc_id text not null references documents(id) on delete cascade,
  version int not null check (version >= 2),
  note text not null check (char_length(note) between 3 and 300),
  published_by text not null,
  published_on date not null,
  unique (doc_id, version),
  check (id = doc_id || '@v' || version)
);

create table if not exists prejoin_documents (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  kind text not null check (kind in ('id_proof', 'pan', 'address_proof', 'education', 'bank_details')),
  status text not null check (status in ('submitted', 'checked')),
  submitted_on date,
  checked_by text,
  checked_on date,
  check (id = employee_id || '__' || kind)
);

alter table issued_documents enable row level security;
alter table policy_versions enable row level security;
alter table prejoin_documents enable row level security;
revoke all on issued_documents, policy_versions, prejoin_documents from anon, authenticated;
grant all on issued_documents, policy_versions, prejoin_documents to service_role;

-- Re-acknowledgement tasks are a new task origin.
alter table tasks drop constraint if exists tasks_origin_check;
alter table tasks add constraint tasks_origin_check check (origin in ('template', 'agent_plan_change', 'exit', 'policy_ack'));

-- 9. Issue a letter: the letter row (unique per joiner + type, unique reference and code) + optionally the exit task
--    it completes (if still at its expected status) + the event. A second issue, or a reference number someone else
--    just took, is a conflict and nothing is written.
create or replace function issue_letter(p_doc jsonb, p_task_id text, p_task_expected text, p_task_patch jsonb, p_event jsonb)
returns void language plpgsql as $$
declare d issued_documents;
begin
  d := jsonb_populate_record(null::issued_documents, p_doc);
  insert into issued_documents values (d.*);
  if p_task_id is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
  end if;
  perform _events_append(jsonb_build_array(p_event));
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: this letter was just issued, or its reference number was just used';
end $$;

-- 10. Publish a policy version: the version row (unique per document + version) + re-acknowledgement task inserts +
--     superseded ack tasks closed (each still at its expected status) + events.
create or replace function publish_policy(p_version jsonb, p_task_updates jsonb, p_task_inserts jsonb, p_events jsonb)
returns void language plpgsql as $$
declare v policy_versions; u jsonb;
begin
  v := jsonb_populate_record(null::policy_versions, p_version);
  insert into policy_versions values (v.*);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: this policy version was just published';
end $$;

-- 11. Pre-joining document status: only if it is still `p_expected` ('not_submitted' = no row). Back to
--     'not_submitted' deletes the row. Status only — the table has no column for a number or a file.
create or replace function prejoin_write(p_id text, p_expected text, p_row jsonb, p_event jsonb)
returns void language plpgsql as $$
declare cur text; r prejoin_documents;
begin
  perform pg_advisory_xact_lock(hashtext('prejoin:' || p_id));
  select status into cur from prejoin_documents where id = p_id for update;
  if cur is null then cur := 'not_submitted'; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: %s is %s, expected %s', p_id, cur, p_expected);
  end if;
  if p_row is null then
    delete from prejoin_documents where id = p_id;
  else
    r := jsonb_populate_record(null::prejoin_documents, p_row);
    insert into prejoin_documents values (r.*)
    on conflict (id) do update set status = excluded.status, submitted_on = excluded.submitted_on, checked_by = excluded.checked_by, checked_on = excluded.checked_on;
  end if;
  perform _events_append(jsonb_build_array(p_event));
end $$;

revoke all on function issue_letter(jsonb, text, text, jsonb, jsonb), publish_policy(jsonb, jsonb, jsonb, jsonb), prejoin_write(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function issue_letter(jsonb, text, text, jsonb, jsonb), publish_policy(jsonb, jsonb, jsonb, jsonb), prejoin_write(text, text, jsonb, jsonb) to service_role;

-- ------------------------------------------------------------------ Joiner Circle (same as migrations/017_circle.sql)
-- 017: Joiner Circle — opt-in profiles, commute-buddy intros, flat/PG board, cohort threads, reports.
-- All server-only (RLS on, no anon/authenticated access): the API decides who sees what. Never in the snapshot.
-- Area level only: there is no column for an address, a location or a phone number.

create table if not exists circle_profiles (
  employee_id text primary key references employees(id) on delete cascade,
  opted_in boolean not null default false,
  area_id text,
  area_text text check (area_text is null or char_length(area_text) between 2 and 60),
  commute_mode text check (commute_mode is null or commute_mode in ('metro', 'bus', 'office_cab', 'auto_cab', 'two_wheeler', 'car', 'walk_cycle')),
  hometown text check (hometown is null or char_length(hometown) between 2 and 60),
  interests text[] not null default '{}',
  updated_on date not null
);

create table if not exists circle_intros (
  id text primary key,
  from_id text not null references employees(id) on delete cascade,
  to_id text not null references employees(id) on delete cascade,
  reason text not null check (char_length(reason) <= 80),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'ignored')),
  created_on date not null,
  decided_on date,
  unique (from_id, to_id),
  check (from_id <> to_id)
);

create table if not exists circle_posts (
  id text primary key,
  kind text not null check (kind in ('flat', 'thread', 'reply')),
  cohort text,
  parent_id text references circle_posts(id) on delete cascade,
  author_id text not null references employees(id) on delete cascade,
  title text check (title is null or char_length(title) between 3 and 120),
  body text not null check (char_length(body) between 3 and 1000),
  created_on date not null,
  expires_on date,
  status text not null default 'visible' check (status in ('visible', 'hidden', 'held', 'ic_routed')),
  screen text not null,
  hidden_by text,
  hidden_reason text check (hidden_reason is null or char_length(hidden_reason) <= 120),
  reports int not null default 0,
  board_queue text[] not null default '{}'
);
create index if not exists circle_posts_parent on circle_posts(parent_id);

create table if not exists circle_reports (
  post_id text not null references circle_posts(id) on delete cascade,
  reporter_id text not null references employees(id) on delete cascade,
  created_on date not null,
  primary key (post_id, reporter_id)
);

alter table circle_profiles enable row level security;
alter table circle_intros enable row level security;
alter table circle_posts enable row level security;
alter table circle_reports enable row level security;
revoke all on circle_profiles, circle_intros, circle_posts, circle_reports from anon, authenticated;
grant all on circle_profiles, circle_intros, circle_posts, circle_reports to service_role;

-- One write + its event, atomically. p_op: profile | intro_new | intro_decide | post | report | moderate.
-- A stale or duplicate write raises P0409 (conflict) and nothing is written.
create or replace function circle_write(p_op text, p_row jsonb, p_expected text, p_event jsonb)
returns void language plpgsql as $$
declare n int;
begin
  if p_op = 'profile' then
    insert into circle_profiles select * from jsonb_populate_record(null::circle_profiles, p_row)
    on conflict (employee_id) do update set opted_in = excluded.opted_in, area_id = excluded.area_id, area_text = excluded.area_text,
      commute_mode = excluded.commute_mode, hometown = excluded.hometown, interests = excluded.interests, updated_on = excluded.updated_on;
  elsif p_op = 'intro_new' then
    insert into circle_intros select * from jsonb_populate_record(null::circle_intros, p_row);
  elsif p_op = 'intro_decide' then
    update circle_intros set status = p_row->>'status', decided_on = (p_row->>'decided_on')::date
      where id = p_row->>'id' and status = p_expected;
    get diagnostics n = row_count;
    if n = 0 then raise exception using errcode = 'P0409', message = 'conflict: this intro was already answered'; end if;
  elsif p_op = 'post' then
    insert into circle_posts select * from jsonb_populate_record(null::circle_posts, p_row);
  elsif p_op = 'report' then
    insert into circle_reports values (p_row->>'post_id', p_row->>'reporter_id', (p_row->>'created_on')::date);
    update circle_posts set reports = reports + 1,
      status = case when status = 'visible' then 'hidden' else status end,
      hidden_reason = case when status = 'visible' then p_row->>'hidden_reason' else hidden_reason end,
      board_queue = board_queue || array[p_row->>'board_line']
      where id = p_row->>'post_id';
  elsif p_op = 'moderate' then
    update circle_posts set status = p_row->>'status', hidden_by = p_row->>'hidden_by', hidden_reason = p_row->>'hidden_reason'
      where id = p_row->>'id' and status = p_expected;
    get diagnostics n = row_count;
    if n = 0 then raise exception using errcode = 'P0409', message = 'conflict: this post was just changed'; end if;
  else
    raise exception 'unknown circle op %', p_op;
  end if;
  perform _events_append(jsonb_build_array(p_event));
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: already done';
end $$;

revoke all on function circle_write(text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function circle_write(text, jsonb, text, jsonb) to service_role;

-- ---------------------------------------------------------------- Nightly demo reset (migration 019)
-- /api/cron/demo-reset calls demo_reset() with the seed: the same reset as this file + seed.sql, in one transaction.
create or replace function _demo_insert(p_table text, p_rows jsonb) returns void language plpgsql set search_path = public as $$
declare cols text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then return; end if;
  -- The columns the seed rows carry (like seed.sql's insert lists), so every other column keeps its default.
  select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(p_rows->0) k;
  execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', p_table, cols, cols, p_table) using p_rows;
end $$;

create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;

revoke all on function _demo_insert(text, jsonb) from public, anon, authenticated;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ meetings calendar (same as migrations/021_meetings.sql)
-- Meetings calendar (idempotent, additive: nothing existing is dropped or rewritten).
-- (020 is the number of the draft auth migration on branch feat/auth-rls, kept in supabase/auth/.)
--   meetings            first-90-day meetings per joiner; times are India wall-clock (IST) as HH:MM text
--   nudges.kind         + 'reschedule' (the Follow-up agent's grouped proposal: move + notices + plan task)
--   meeting_write       a postpone request / "mark done" + its event, only if the meeting is unchanged since read
--   decide_reschedule   approve / dismiss a reschedule: decide_nudge + the meeting change, in ONE transaction
--   demo_reset          now also empties and reloads meetings (db:reset and the nightly reset restore them)

create table if not exists meetings (
  id text primary key,
  title text not null check (char_length(title) between 2 and 120),
  kind text not null check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'buddy_coffee', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90', 'cohort', 'shadowing')), -- buddy_coffee: migration 023; cohort: 025; shadowing: 027
  joiner_id text not null references employees(id) on delete cascade,
  attendee_ids text[] not null default '{}',
  date date not null,
  start_time text not null check (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  end_time text not null check (end_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  location text not null,
  link text,
  status text not null default 'scheduled' check (status in ('scheduled', 'postponed', 'cancelled', 'done')),
  task_id text references tasks(id) on delete set null,
  prev_slot jsonb,
  reschedule_reason text check (reschedule_reason is null or char_length(reschedule_reason) <= 200),
  rescheduled_on date,
  request jsonb,
  done_on date,
  created_on date,
  check (end_time > start_time)
);
create index if not exists meetings_joiner on meetings (joiner_id, date);

-- Same access as the other demo tables the browser syncs live: read-only for the publishable key, writes only
-- through the server (secret key) and the functions below.
alter table meetings enable row level security;
drop policy if exists meetings_read on meetings;
create policy meetings_read on meetings for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on meetings from anon, authenticated;
grant all on meetings to service_role;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'meetings') then
    alter publication supabase_realtime add table meetings;
  end if;
end $$;

alter table nudges drop constraint if exists nudges_kind_check;
alter table nudges add constraint nudges_kind_check check (kind in ('reminder', 'escalation', 'plan_change', 'exit_action', 'learning', 'reschedule'));

-- The meeting must still be where the caller saw it (same day, times and status), else P0409 → HTTP 409.
create or replace function _meeting_expect(p_id text, p_expected jsonb) returns void language plpgsql as $$
declare m meetings;
begin
  select * into m from meetings where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'meeting not found: ' || p_id; end if;
  if to_char(m.date, 'YYYY-MM-DD') is distinct from p_expected->>'date' or m.start_time is distinct from p_expected->>'start'
     or m.end_time is distinct from p_expected->>'end' or (p_expected ? 'status' and m.status is distinct from p_expected->>'status') then
    raise exception using errcode = 'P0409', message = format('conflict: meeting %s changed since it was read', p_id);
  end if;
end $$;

create or replace function _meeting_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare r meetings;
begin
  r := jsonb_populate_record(null::meetings, p_patch);
  update meetings m set
    date              = case when p_patch ? 'date'              then r.date              else m.date end,
    start_time        = case when p_patch ? 'start_time'        then r.start_time        else m.start_time end,
    end_time          = case when p_patch ? 'end_time'          then r.end_time          else m.end_time end,
    status            = case when p_patch ? 'status'            then r.status            else m.status end,
    prev_slot         = case when p_patch ? 'prev_slot'         then r.prev_slot         else m.prev_slot end,
    reschedule_reason = case when p_patch ? 'reschedule_reason' then r.reschedule_reason else m.reschedule_reason end,
    rescheduled_on    = case when p_patch ? 'rescheduled_on'    then r.rescheduled_on    else m.rescheduled_on end,
    request           = case when p_patch ? 'request'           then r.request           else m.request end,
    done_on           = case when p_patch ? 'done_on'           then r.done_on           else m.done_on end
  where m.id = p_id;
end $$;

create or replace function meeting_write(p_id text, p_expected jsonb, p_patch jsonb, p_event jsonb) returns void language plpgsql as $$
begin
  perform _meeting_expect(p_id, p_expected);
  perform _meeting_patch(p_id, p_patch);
  perform _events_append(jsonb_build_array(p_event));
end $$;

create or replace function decide_reschedule(
  p_nudge_id text, p_expected_status text, p_patch jsonb, p_task_updates jsonb, p_events jsonb,
  p_meeting_id text, p_meeting_expected jsonb, p_meeting_patch jsonb
) returns void language plpgsql as $$
begin
  perform _meeting_expect(p_meeting_id, p_meeting_expected);
  perform decide_nudge(p_nudge_id, p_expected_status, p_patch, '[]'::jsonb, p_task_updates, p_events, null);
  perform _meeting_patch(p_meeting_id, p_meeting_patch);
end $$;

revoke all on function _meeting_expect(text, jsonb) from public, anon, authenticated;
revoke all on function _meeting_patch(text, jsonb) from public, anon, authenticated;
revoke all on function meeting_write(text, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function _meeting_expect(text, jsonb) to service_role;
grant execute on function _meeting_patch(text, jsonb) to service_role;
grant execute on function meeting_write(text, jsonb, jsonb, jsonb) to service_role;
grant execute on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) to service_role;

-- demo_reset (migration 019) + meetings: the same seed, now with the meetings table.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ meetings slot re-check on approval (same as migrations/022_meeting_slot_check.sql)
create or replace function _meeting_slot_free(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare m meetings; clash text;
begin
  if not (p_patch ? 'date') then return; end if;
  perform pg_advisory_xact_lock(hashtext('meetings.reschedule'));
  select * into m from meetings where id = p_id;
  select o.id into clash from meetings o
   where o.id <> p_id and o.status in ('scheduled', 'postponed')
     and o.date = (p_patch->>'date')::date
     and o.start_time < p_patch->>'end_time' and p_patch->>'start_time' < o.end_time
     and o.attendee_ids && m.attendee_ids
   limit 1;
  if clash is not null then
    raise exception using errcode = 'P0409', message = format('conflict: slot no longer free (%s)', clash);
  end if;
end $$;

create or replace function decide_reschedule(
  p_nudge_id text, p_expected_status text, p_patch jsonb, p_task_updates jsonb, p_events jsonb,
  p_meeting_id text, p_meeting_expected jsonb, p_meeting_patch jsonb
) returns void language plpgsql as $$
begin
  perform _meeting_expect(p_meeting_id, p_meeting_expected);
  perform _meeting_slot_free(p_meeting_id, p_meeting_patch);
  perform decide_nudge(p_nudge_id, p_expected_status, p_patch, '[]'::jsonb, p_task_updates, p_events, null);
  perform _meeting_patch(p_meeting_id, p_meeting_patch);
end $$;

revoke all on function _meeting_slot_free(text, jsonb) from public, anon, authenticated;
grant execute on function _meeting_slot_free(text, jsonb) to service_role;
revoke all on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) to service_role;

-- ------------------------------------------------------------------ Autopilot (same as migrations/024_autopilot.sql)

create table if not exists app_settings (
  id int primary key default 1 check (id = 1),     -- one row
  autopilot boolean not null default false,        -- HR's switch: the agents approve low-risk proposals themselves
  updated_by text,                                 -- the HR employee who last changed it (null after a reset)
  updated_at timestamptz
);
insert into app_settings (id, autopilot) values (1, false) on conflict (id) do nothing;
-- The browser may read it; only server code (service role) writes it, and the server lets only HR change it.
alter table app_settings enable row level security;
drop policy if exists app_settings_read on app_settings;
create policy app_settings_read on app_settings for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on app_settings from anon, authenticated;
grant all on app_settings to service_role;

-- demo_reset, final version: also turns Autopilot off.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ 026: the AI pre-joining pack
create table if not exists ai_drafts (
  id text primary key,                                   -- drf_<joiner>__<kind>: one draft per kind per joiner
  joiner_id text not null references employees(id) on delete cascade,
  kind text not null check (kind in ('welcome_email', 'manager_brief', 'success_measures', 'kra', 'calls', 'it_readiness')),
  content text not null,
  status text not null default 'draft' check (status in ('draft', 'edited', 'approved', 'sent')),  -- sent = simulated
  generated_by text not null check (generated_by in ('llm', 'rules')),
  model text,                                            -- the model that wrote it (llm only)
  seeded boolean not null default false,                 -- written by rules for the demo seed
  data jsonb,                                            -- the proposed call slots (kind calls)
  approved_by text,                                      -- an employee id, or agent:autopilot (welcome email only)
  approved_at timestamptz,
  confirmed_by text,                                     -- KRAs: the joiner confirms after the manager's approval
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_drafts_joiner on ai_drafts (joiner_id);
-- The browser may read; only server routes (service role) write.
alter table ai_drafts enable row level security;
drop policy if exists ai_drafts_read on ai_drafts;
create policy ai_drafts_read on ai_drafts for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on ai_drafts from anon, authenticated;
grant all on ai_drafts to service_role;

-- demo_reset, final version: also reloads the seeded pack drafts.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings', 'ai_drafts'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ migration 027: past-cohort learning
create table if not exists past_cohort (
  id text primary key,                         -- pc_NN: NOT one of the current joiners
  name text not null,                          -- only to introduce a mentor; never used in any calculation
  department text not null,
  designation text not null,
  joined_on date not null,
  years_in_role numeric(3,1) not null,
  mentor_opt_in boolean not null default false,
  -- onboarding record
  shadow_done_day int,                         -- journey day shadowing was finished (null = never finished)
  shadowing_days int not null,
  buddy_calls_m1 int not null,
  manager_calls_m1 int not null,
  job_check_first_try boolean not null,
  check_score int not null check (check_score between 0 and 100),
  posh_done_day int not null,
  kra_day int,
  mandatory_done_by_d30 boolean not null,
  -- outcomes
  days_to_go_live int not null,
  review_rating int not null check (review_rating between 1 and 5),
  survey30 int not null check (survey30 between 1 and 5),
  survey90 int not null check (survey90 between 1 and 5),
  retained_12m boolean not null
);
comment on table past_cohort is 'Fictional earlier cohort (demo data). Onboarding behaviour and outcomes only: no age, gender, college or other personal attributes.';
alter table past_cohort enable row level security;
drop policy if exists past_cohort_read on past_cohort;
create policy past_cohort_read on past_cohort for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on past_cohort from anon, authenticated;
grant all on past_cohort to service_role;

create table if not exists learning_plans (
  id text primary key,                         -- lp_<joiner>: one saved plan per joiner
  joiner_id text not null references employees(id) on delete cascade,
  doc_id text not null,                        -- the approved department learning path it was built from
  topics jsonb not null,
  questions jsonb not null,                    -- the short check (answers stay server-side)
  practice jsonb not null default '[]',        -- steps from the past cohort, each with its source pattern
  generated_by text not null check (generated_by in ('llm', 'rules')),
  model text,
  review jsonb,                                -- the second model's verdict on the check
  saved boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);
alter table learning_plans enable row level security;
drop policy if exists learning_plans_read on learning_plans;
create policy learning_plans_read on learning_plans for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on learning_plans from anon, authenticated;
grant all on learning_plans to service_role;

alter table meetings drop constraint if exists meetings_kind_check;
alter table meetings add constraint meetings_kind_check
  check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'buddy_coffee', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90', 'cohort', 'shadowing'));

-- The fictional earlier cohort (src/data/pastCohort.ts, fixed seed): reloaded so this file is the source of truth.
delete from past_cohort;
insert into past_cohort (id, name, department, designation, joined_on, years_in_role, mentor_opt_in, shadow_done_day, shadowing_days, buddy_calls_m1, manager_calls_m1, job_check_first_try, check_score, posh_done_day, kra_day, mandatory_done_by_d30, days_to_go_live, review_rating, survey30, survey90, retained_12m) values
  ('pc_01', 'Aditi Agarwal', 'Technology', 'Software Engineer', '2024-01-01', 2.4, false, 21, 9, 3, 3, true, 100, 9, null, true, 42, 2, 4, 2, true),
  ('pc_02', 'Nikhil Jain', 'Technology', 'Software Engineer', '2025-02-04', 1.6, false, 22, 6, 3, 1, false, 78, 2, 30, true, 45, 3, 4, 3, false),
  ('pc_03', 'Sana Upadhyay', 'Technology', 'Software Engineer', '2024-03-07', 2.7, false, 19, 7, 4, 1, false, 84, 4, 12, false, 34, 3, 2, 3, true),
  ('pc_04', 'Varun Bhatt', 'Technology', 'Software Engineer', '2025-04-10', 1.7, false, null, 1, 4, 4, true, 91, 2, 14, true, 27, 4, 5, 5, true),
  ('pc_05', 'Ritika Lal', 'Technology', 'Software Engineer', '2024-05-13', 1.2, false, null, 3, 1, 3, true, 94, 14, 12, true, 30, 4, 4, 4, true),
  ('pc_06', 'Farhan Vora', 'Technology', 'Software Engineer', '2025-06-16', 1.7, false, 21, 5, 2, 5, false, 65, 15, 13, true, 31, 4, 4, 4, true),
  ('pc_07', 'Anjali Chopra', 'Technology', 'Product Engineer', '2024-07-19', 1.6, false, 18, 10, 4, 3, true, 83, 17, 13, false, 30, 5, 4, 5, true),
  ('pc_08', 'Siddharth Naidu', 'Technology', 'Product Engineer', '2025-08-22', 2.1, true, null, 0, 3, 2, false, 80, 13, 26, false, 41, 2, 4, 3, false),
  ('pc_09', 'Divya Wadhwa', 'Technology', 'Product Engineer', '2024-09-25', 2.3, true, 19, 6, 2, 2, true, 92, 12, 20, true, 26, 5, 4, 5, true),
  ('pc_10', 'Harsh Dutta', 'Technology', 'Product Engineer', '2025-10-01', 2.4, false, 22, 7, 4, 1, false, 60, 15, null, false, 33, 3, 2, 3, true),
  ('pc_11', 'Lavanya Pillai', 'Technology', 'Product Engineer', '2024-11-04', 1.6, false, 23, 5, 4, 3, true, 81, 7, 22, true, 30, 4, 5, 4, true),
  ('pc_12', 'Manav Bose', 'Technology', 'Product Engineer', '2025-12-07', 1.8, true, 22, 5, 4, 2, true, 91, 18, 15, true, 27, 5, 4, 4, true),
  ('pc_13', 'Nandini Fernandes', 'HR', 'Talent Acquisition Associate', '2024-01-10', 2, false, 27, 5, 4, 4, false, 83, 5, 15, true, 34, 3, 3, 3, false),
  ('pc_14', 'Omkar Qureshi', 'HR', 'Talent Acquisition Associate', '2025-02-13', 1.7, false, 25, 10, 0, 1, false, 72, 5, 15, false, 38, 3, 2, 2, true),
  ('pc_15', 'Pallavi Sethi', 'HR', 'Talent Acquisition Associate', '2024-03-16', 2.8, true, null, 3, 3, 4, true, 97, 20, 14, true, 45, 3, 2, 3, true),
  ('pc_16', 'Rajat Ghosh', 'HR', 'Talent Acquisition Associate', '2025-04-19', 2.6, true, null, 0, 0, 1, true, 80, 5, 12, true, 34, 2, 3, 2, false),
  ('pc_17', 'Sakshi Saxena', 'HR', 'Talent Acquisition Associate', '2024-05-22', 1.4, true, 24, 6, 2, 1, true, 84, 20, 16, true, 31, 4, 5, 4, true),
  ('pc_18', 'Tejas Krishnan', 'HR', 'Talent Acquisition Associate', '2025-06-25', 1.7, false, 27, 5, 3, 1, false, 72, 7, 28, false, 31, 4, 4, 4, true),
  ('pc_19', 'Uma Hegde', 'HR', 'People Operations Associate', '2024-07-01', 2.3, true, 32, 8, 1, 4, true, 81, 7, 15, false, 27, 4, 5, 5, true),
  ('pc_20', 'Yash Thakur', 'HR', 'People Operations Associate', '2025-08-04', 2.8, false, 21, 7, 1, 4, true, 94, 14, 12, true, 29, 4, 4, 4, true),
  ('pc_21', 'Zoya Agarwal', 'HR', 'People Operations Associate', '2024-09-07', 1.2, true, null, 2, 0, 1, false, 65, 3, 12, false, 30, 5, 5, 5, true),
  ('pc_22', 'Gaurav Jain', 'HR', 'People Operations Associate', '2025-10-10', 2.5, false, 20, 8, 1, 2, true, 86, 3, 14, false, 45, 2, 3, 2, true),
  ('pc_23', 'Bhavna Upadhyay', 'HR', 'People Operations Associate', '2024-11-13', 1.3, false, null, 1, 1, 1, true, 88, 3, 27, false, 43, 3, 4, 3, true),
  ('pc_24', 'Chirag Bhatt', 'HR', 'People Operations Associate', '2025-12-16', 1.1, true, 27, 8, 4, 5, true, 86, 4, 14, false, 44, 3, 2, 3, true),
  ('pc_25', 'Esha Lal', 'Customer Success', 'CS Associate', '2024-01-19', 1.8, false, 40, 6, 0, 2, false, 72, 5, 14, true, 39, 3, 2, 3, true),
  ('pc_26', 'Hemant Vora', 'Customer Success', 'CS Associate', '2025-02-22', 1.2, false, 19, 7, 2, 1, true, 84, 12, 30, true, 30, 5, 4, 5, true),
  ('pc_27', 'Ira Chopra', 'Customer Success', 'CS Associate', '2024-03-25', 1.3, false, 25, 7, 1, 3, true, 94, 4, 13, false, 29, 4, 4, 5, true),
  ('pc_28', 'Jatin Naidu', 'Customer Success', 'CS Associate', '2025-04-01', 1.2, true, null, 2, 0, 1, false, 62, 16, 26, false, 36, 3, 3, 2, true),
  ('pc_29', 'Kriti Wadhwa', 'Customer Success', 'CS Associate', '2024-05-04', 1.7, false, 24, 7, 2, 1, false, 77, 20, 15, true, 33, 2, 3, 3, false),
  ('pc_30', 'Mohit Dutta', 'Customer Success', 'CS Associate', '2025-06-07', 1.3, true, null, 0, 4, 2, true, 90, 5, 16, true, 36, 2, 2, 3, false),
  ('pc_31', 'Aditi Qureshi', 'Customer Success', 'CS Associate', '2024-07-10', 1.6, false, 18, 10, 1, 5, true, 90, 7, null, true, 27, 4, 5, 4, true),
  ('pc_32', 'Nikhil Sethi', 'Customer Success', 'CS Associate', '2025-08-13', 2.1, true, 31, 7, 0, 2, true, 99, 6, 13, true, 26, 5, 5, 4, true),
  ('pc_33', 'Sana Ghosh', 'Customer Success', 'CS Associate', '2024-09-16', 2.1, true, null, 1, 0, 1, false, 69, 12, 12, true, 38, 2, 3, 2, true),
  ('pc_34', 'Varun Saxena', 'Customer Success', 'CS Associate', '2025-10-19', 2.7, false, null, 2, 1, 1, true, 87, 3, 20, true, 33, 2, 2, 2, true),
  ('pc_35', 'Ritika Krishnan', 'Customer Success', 'CS Associate', '2024-11-22', 2.5, false, 37, 9, 2, 5, true, 91, 4, 13, false, 42, 3, 4, 2, false),
  ('pc_36', 'Farhan Hegde', 'Customer Success', 'CS Associate', '2025-12-25', 2.4, false, 19, 5, 3, 2, false, 60, 9, 21, true, 37, 3, 4, 3, true),
  ('pc_37', 'Anjali Thakur', 'Product', 'Associate Product Manager', '2024-01-01', 1.9, true, 19, 10, 3, 4, true, 85, 2, 29, true, 26, 5, 4, 5, true),
  ('pc_38', 'Siddharth Agarwal', 'Product', 'Associate Product Manager', '2025-02-04', 2.4, true, 24, 9, 3, 2, false, 75, 7, 15, true, 26, 4, 4, 5, true),
  ('pc_39', 'Divya Jain', 'Product', 'Associate Product Manager', '2024-03-07', 2.3, true, 21, 9, 4, 3, true, 92, 7, 12, false, 29, 4, 5, 5, true),
  ('pc_40', 'Harsh Upadhyay', 'Product', 'Associate Product Manager', '2025-04-10', 1.2, true, 22, 9, 0, 4, true, 95, 2, 12, false, 29, 5, 5, 4, true),
  ('pc_41', 'Lavanya Bhatt', 'Product', 'Associate Product Manager', '2024-05-13', 2.5, false, null, 1, 4, 1, true, 86, 6, 21, false, 41, 3, 3, 2, true),
  ('pc_42', 'Manav Lal', 'Product', 'Associate Product Manager', '2025-06-16', 2.5, false, 19, 8, 0, 4, false, 73, 4, 16, true, 31, 4, 4, 4, true),
  ('pc_43', 'Nandini Vora', 'Product', 'Product Manager', '2024-07-19', 1.6, false, 19, 5, 3, 1, false, 75, 3, 15, true, 37, 2, 4, 2, false),
  ('pc_44', 'Omkar Chopra', 'Product', 'Product Manager', '2025-08-22', 2.7, false, null, 0, 1, 5, true, 86, 6, 24, true, 42, 3, 3, 3, true),
  ('pc_45', 'Pallavi Naidu', 'Product', 'Product Manager', '2024-09-25', 2.2, false, 18, 9, 3, 1, true, 82, 4, 12, true, 27, 4, 5, 5, true),
  ('pc_46', 'Rajat Wadhwa', 'Product', 'Product Manager', '2025-10-01', 1.1, false, 33, 5, 0, 5, true, 100, 6, 18, true, 36, 2, 4, 2, true),
  ('pc_47', 'Sakshi Dutta', 'Product', 'Product Manager', '2024-11-04', 1.9, false, 31, 5, 1, 1, true, 94, 7, 16, true, 28, 5, 4, 4, true),
  ('pc_48', 'Tejas Pillai', 'Product', 'Product Manager', '2025-12-07', 1.2, true, 36, 10, 0, 4, false, 71, 5, 14, true, 27, 4, 5, 5, true),
  ('pc_49', 'Uma Bose', 'Operations', 'Operations Associate', '2024-01-10', 2.4, false, 36, 6, 2, 2, true, 80, 2, 12, true, 33, 3, 2, 3, false),
  ('pc_50', 'Yash Fernandes', 'Operations', 'Operations Associate', '2025-02-13', 2.7, false, 25, 6, 3, 1, true, 95, 12, 24, true, 28, 5, 4, 5, true),
  ('pc_51', 'Zoya Qureshi', 'Operations', 'Operations Associate', '2024-03-16', 1.6, false, 36, 5, 2, 1, true, 84, 7, 23, true, 37, 2, 4, 3, true),
  ('pc_52', 'Gaurav Sethi', 'Operations', 'Operations Associate', '2025-04-19', 2.4, false, null, 1, 3, 3, true, 93, 19, 14, true, 30, 4, 4, 5, true),
  ('pc_53', 'Bhavna Ghosh', 'Operations', 'Operations Associate', '2024-05-22', 2.6, false, 34, 5, 3, 2, true, 95, 5, 14, true, 28, 5, 4, 5, true),
  ('pc_54', 'Chirag Saxena', 'Operations', 'Operations Associate', '2025-06-25', 1.1, true, 20, 10, 0, 4, false, 63, 6, 12, true, 28, 5, 4, 4, true),
  ('pc_55', 'Esha Krishnan', 'Operations', 'Operations Associate', '2024-07-01', 1.3, true, 25, 8, 4, 3, false, 77, 20, 23, false, 29, 4, 5, 5, true),
  ('pc_56', 'Hemant Hegde', 'Operations', 'Operations Associate', '2025-08-04', 2.3, false, null, 3, 0, 1, false, 75, 16, 13, true, 36, 3, 4, 2, false),
  ('pc_57', 'Ira Thakur', 'Operations', 'Operations Associate', '2024-09-07', 2.8, false, 37, 10, 1, 5, true, 87, 6, 13, true, 34, 3, 3, 3, true),
  ('pc_58', 'Jatin Agarwal', 'Operations', 'Operations Associate', '2025-10-10', 2.7, true, 22, 8, 3, 1, false, 81, 7, 24, true, 30, 5, 5, 5, true),
  ('pc_59', 'Kriti Jain', 'Operations', 'Operations Associate', '2024-11-13', 1.8, true, 31, 9, 1, 3, true, 82, 6, 18, true, 36, 2, 3, 3, true),
  ('pc_60', 'Mohit Upadhyay', 'Operations', 'Operations Associate', '2025-12-16', 2.6, false, 18, 6, 1, 2, false, 81, 6, 23, false, 36, 2, 3, 3, true);


-- demo_reset (migration 026) + learning_plans emptied: the seed has none.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate learning_plans, ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings', 'ai_drafts'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ migration 028: outcome learning
create table if not exists reward_events (
  id text primary key,                         -- ch_<nudge>_<decision> (a choice) or rw_<nudge>_<decision> (its reward)
  kind text not null check (kind in ('choice', 'reward')),
  decision text not null check (decision in ('at_risk', 'reminder_time', 'reminder_tone', 'welcome_email')),
  arm text not null,                           -- the strategy chosen
  nudge_id text,                               -- the proposal it belongs to
  joiner_id text not null references employees(id) on delete cascade,
  reward int not null check (reward in (-1, 0, 1)),   -- 0 = a choice, pending; ±1 = the result
  rule text,                                   -- choice: thompson / default; reward: done_in_time, ignored, rejected…
  reason text not null check (char_length(reason) <= 500),
  on_date date not null,                       -- simulated day
  created_at timestamptz not null default now()
);
create index if not exists reward_events_nudge on reward_events (nudge_id);
alter table reward_events enable row level security;
drop policy if exists reward_events_read on reward_events;
create policy reward_events_read on reward_events for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on reward_events from anon, authenticated;
grant all on reward_events to service_role;

create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate reward_events, learning_plans, ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings', 'ai_drafts'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- 029
-- Prompt 6 (HRMS connector, morning briefs, skip-level prep, CEO cohort questions, business overview). Additive and
-- idempotent:
--   hrms_events       each new-hire event from an HRMS (Keka, Darwinbox, greytHR, BambooHR or the "Simulate new hire"
--                     button): the standard payload, the steps taken, the joiner created. Emptied by the reset (the
--                     joiners it created go with the employees).
--   ai_briefs         morning briefs (per person), skip-level talking points (per joiner) and the CEO cohort's question
--                     themes: the content shown, AI-polished or the rules wording. Emptied by the reset.
--   cohort_questions  anonymous questions for the Week-4 CEO session: the text and the session only, no person.
--   doc_summaries     the 2-minute summary of a source document (business overview), with the second model's verdict.
--                     An AI cache like quiz_cache: kept by the reset, so no LLM call is ever needed on reset.
--   demo_reset        empties the first three; reseeds the cohort questions.
-- All four are server-only (no anon read): skip-level briefs and the questions are sensitive.

create table if not exists hrms_events (
  id text primary key,
  platform text not null check (platform in ('keka', 'darwinbox', 'greythr', 'bamboohr', 'standard')),
  external_id text,
  payload jsonb not null,                       -- the standard payload (never the secret)
  status text not null check (status in ('done', 'failed')),
  steps jsonb not null default '[]'::jsonb,     -- [{step, ok, detail}]
  joiner_id text references employees(id) on delete set null,
  simulated boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists ai_briefs (
  id text primary key,                          -- mb_<person>_<day>, skl_<joiner>, cq_<session>
  kind text not null check (kind in ('morning', 'skip_level', 'cohort_themes')),
  subject_id text not null,                     -- the person (morning), the joiner (skip-level) or the session
  content jsonb not null,
  source text not null check (source in ('llm', 'rules')),
  model text,
  reason text,                                  -- why the rules wording was used, if it was
  on_date date not null,                        -- simulated day
  created_at timestamptz not null default now()
);

create table if not exists cohort_questions (
  id text primary key,
  session_id text not null,                     -- the CEO session (week of)
  question text not null check (char_length(question) between 5 and 300),
  on_date date not null,
  created_at timestamptz not null default now()
);
comment on table cohort_questions is 'Anonymous by design: no person, email or address is stored with a question.';

create table if not exists doc_summaries (
  id text primary key,                          -- <doc>@v<version>
  doc_id text not null,
  version int not null,
  summary text not null check (char_length(summary) <= 2000),
  source text not null check (source in ('llm', 'rules')),
  model text,
  review text,                                  -- the second model's verdict, or why the rules wording is used
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['hrms_events', 'ai_briefs', 'cohort_questions', 'doc_summaries'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant all on %I to service_role', t);
  end loop;
end $$;

-- demo_reset (migration 028) + briefs, cohort questions and HRMS events emptied; the cohort questions reseeded.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate hrms_events, cohort_questions, ai_briefs, reward_events, learning_plans, ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings', 'ai_drafts', 'cohort_questions'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ migration 030 (reject reasons, propensity log)
-- Outcome-learning honesty (src/lib/learning.ts). Additive and idempotent:
--   nudges.reject_reason      the one-click reason a person gave for saying no to a proposal (optional in the UI; the
--                             server stores "other" when none is picked). Only "wrong_recommendation" counts against
--                             the strategy; the others are recorded at 0. Written by server routes only (decide_nudge).
--   reward_events.options     a choice's log: every strategy with its chance of being chosen ([{arm, p}])
--   reward_events.propensity  the chosen strategy's chance (Thompson sampling; 1 when nothing was left to chance, as
--                             for the at-risk intervention, which never explores). Logged so the policy can be
--                             evaluated offline later (inverse propensity scoring).
--   reward_events.window_end  the last day of the choice's outcome window (3 working days)
-- The new columns follow their tables' rules: readable as the rows already are, written only by the service role.

alter table nudges add column if not exists reject_reason text;
alter table nudges drop constraint if exists nudges_reject_reason_check;
alter table nudges add constraint nudges_reject_reason_check
  check (reject_reason is null or reject_reason in ('wrong_recommendation', 'person_unavailable', 'policy_timing', 'already_handled', 'other'));

alter table reward_events add column if not exists options jsonb;
alter table reward_events add column if not exists propensity numeric;
alter table reward_events add column if not exists window_end date;
alter table reward_events drop constraint if exists reward_events_propensity_check;
alter table reward_events add constraint reward_events_propensity_check check (propensity is null or (propensity >= 0 and propensity <= 1));

-- Internal: apply a partial patch to one proposal (only the keys present change) — now with reject_reason.
create or replace function _nudge_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare n nudges;
begin
  n := jsonb_populate_record(null::nudges, p_patch);
  update nudges t set
    status           = case when p_patch ? 'status'           then n.status           else t.status end,
    decided_by       = case when p_patch ? 'decided_by'       then n.decided_by       else t.decided_by end,
    decided_at       = case when p_patch ? 'decided_at'       then n.decided_at       else t.decided_at end,
    decided_on       = case when p_patch ? 'decided_on'       then n.decided_on       else t.decided_on end,
    dismiss_reason   = case when p_patch ? 'dismiss_reason'   then n.dismiss_reason   else t.dismiss_reason end,
    reject_reason    = case when p_patch ? 'reject_reason'    then n.reject_reason    else t.reject_reason end,
    draft_text       = case when p_patch ? 'draft_text'       then n.draft_text       else t.draft_text end,
    draft_source     = case when p_patch ? 'draft_source'     then n.draft_source     else t.draft_source end,
    summary          = case when p_patch ? 'summary'          then n.summary          else t.summary end,
    recipient_role   = case when p_patch ? 'recipient_role'   then n.recipient_role   else t.recipient_role end,
    recipient_id     = case when p_patch ? 'recipient_id'     then n.recipient_id     else t.recipient_id end,
    signals          = case when p_patch ? 'signals'          then n.signals          else t.signals end,
    proposed_changes = case when p_patch ? 'proposed_changes' then n.proposed_changes else t.proposed_changes end,
    run_id           = case when p_patch ? 'run_id'           then n.run_id           else t.run_id end,
    updated_at       = case when p_patch ? 'updated_at'       then n.updated_at       else t.updated_at end
  where t.id = p_id;
end $$;
revoke all on function _nudge_patch(text, jsonb) from public, anon, authenticated;
grant execute on function _nudge_patch(text, jsonb) to service_role;
