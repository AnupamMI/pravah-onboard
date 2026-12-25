-- Pravah Onboard schema. Safe to re-run: drops and recreates every demo table, except quiz_cache (below).
-- Writes happen only in server routes with the secret key; the browser (anon / publishable key) can only SELECT.

drop table if exists anon_questions, quiz_attempts, agent_messages, events, nudges, feedback, tasks, template_activities,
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
  verify text not null default 'none' check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify'))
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
  verify text not null default 'none' check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify')),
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
  kind text not null check (kind in ('manager_note', 'buddy_note', 'day30_survey', 'day90_survey')),
  rating int check (rating between 1 and 5),
  text text not null default '',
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

-- "Ask HR anything, anonymously". Deliberately NO user id, email, session, tab or IP column: there is nothing to
-- link a question to a person. created_at is a simulated DAY (no time of day). department is null unless 3+
-- joiners share it. Safety questions (harassment, abuse, self-harm…) are never stored. RLS: no anon access at all
-- (unanswered questions stay on the server); answered ones reach browsers through /api/state as the public FAQ.
create table anon_questions (
  id text primary key default gen_random_uuid()::text,
  question text not null check (char_length(question) between 1 and 500),
  created_at date not null,
  department text,
  status text not null check (status in ('ai_answered', 'pending', 'answered', 'hidden')),
  reply text,
  replied_at date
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
-- quiz_attempts and quiz_cache get RLS with NO policy at all: they hold correct answers, so anon can't even read them.
-- anon_questions likewise: unanswered questions are for HR only.
do $$
declare t text;
begin
  foreach t in array array['employees', 'journey_templates', 'template_activities', 'tasks', 'feedback', 'nudges',
                           'agent_messages', 'events', 'documents', 'app_clock'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to anon, authenticated using (true)', t || '_read', t);
    -- Defense in depth: also remove the table-level write grants Supabase gives anon by default.
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', t);
  end loop;
  foreach t in array array['quiz_attempts', 'quiz_cache', 'anon_questions'] loop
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
  foreach t in array array['tasks', 'feedback', 'nudges', 'events', 'agent_messages', 'app_clock'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
