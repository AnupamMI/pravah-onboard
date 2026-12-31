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
