-- Evidence-based completion: verification rule per activity, awaiting_verification status, knowledge-check
-- attempts and the LLM question cache. Idempotent, non-destructive. Data for existing rows: 006 (generated).
alter table template_activities add column if not exists verify text not null default 'none';
alter table tasks add column if not exists verify text not null default 'none';
alter table tasks add column if not exists verified_by text;
alter table tasks add column if not exists verified_at timestamptz;
alter table tasks add column if not exists opened_docs text[] not null default '{}';
alter table tasks add column if not exists opened_at timestamptz;
alter table tasks add column if not exists time_spent_s int not null default 0;
alter table documents add column if not exists version int not null default 1;
alter table documents add column if not exists approved boolean not null default true;

alter table tasks drop constraint if exists tasks_status_check;
alter table tasks add constraint tasks_status_check check (status in ('not_started', 'in_progress', 'awaiting_verification', 'completed'));
alter table tasks drop constraint if exists tasks_verify_check;
alter table tasks add constraint tasks_verify_check check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify'));
alter table template_activities drop constraint if exists template_activities_verify_check;
alter table template_activities add constraint template_activities_verify_check check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify'));

create table if not exists quiz_attempts (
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
  duration_s int,
  reflection text,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  on_date date not null
);
create index if not exists quiz_attempts_task_idx on quiz_attempts(task_id);

create table if not exists quiz_cache (
  id text primary key,
  doc_id text not null,
  version int not null,
  questions jsonb not null,
  model text,
  created_at timestamptz not null default now()
);

-- Correct answers live in these two tables: RLS on, no policy, no grants → unreadable with the anon key.
alter table quiz_attempts enable row level security;
alter table quiz_cache enable row level security;
revoke all on quiz_attempts from anon, authenticated;
revoke all on quiz_cache from anon, authenticated;
