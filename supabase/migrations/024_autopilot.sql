-- Autopilot (src/lib/autopilot.ts): one settings row with HR's switch, off by default. Additive and idempotent: a new
-- table, its single row, read-only for the browser; demo_reset() (the nightly reset and db:reset's twin) now also
-- turns Autopilot off again. Nothing else changes.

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

-- demo_reset (migration 021) + app_settings: the same seed, and Autopilot back to off.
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
