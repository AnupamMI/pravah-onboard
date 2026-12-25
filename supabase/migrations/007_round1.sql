-- Round 1: reading gate, 1:1 prompts, integrity signals, anonymous questions. Idempotent, non-destructive.
alter table tasks add column if not exists read_progress jsonb not null default '{}';
alter table tasks add column if not exists talk_prompts text[];
alter table tasks add column if not exists talk_source text;
alter table tasks add column if not exists discussed_by text references employees(id) on delete set null;
alter table tasks add column if not exists discussed_at timestamptz;
alter table quiz_attempts add column if not exists signals jsonb;

create table if not exists anon_questions (
  id text primary key default gen_random_uuid()::text,
  question text not null check (char_length(question) between 1 and 500),
  created_at date not null,
  department text,
  status text not null check (status in ('ai_answered', 'pending', 'answered', 'hidden')),
  reply text,
  replied_at date
);
alter table anon_questions enable row level security;
revoke all on anon_questions from anon, authenticated;
