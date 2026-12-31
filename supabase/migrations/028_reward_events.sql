-- Outcome learning (src/lib/learning.ts). Additive and idempotent:
--   reward_events   each strategy the agents chose (reward 0 while pending) and its result (+1 / −1): a task done
--                   within 3 working days, the next pulse up, the meeting held; ignored past 3 working days, the pulse
--                   down, a person rejecting or undoing the proposal. The starting history (fictional earlier cohort)
--                   is in code (src/data/pastStrategies.ts), not here.
--   demo_reset      now also empties reward_events (the reset's agent run records its choices again)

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

-- demo_reset (migration 027) + reward_events emptied.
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
