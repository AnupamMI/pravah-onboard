-- The AI pre-joining pack (src/lib/prejoinPack.ts): one draft per pre-joining activity per joiner — welcome email,
-- manager brief, success measures, KRAs, manager & buddy calls, IT readiness reminder. Additive and idempotent: a new
-- table, read-only for the browser; demo_reset() now also empties it and reloads the seeded (rules-written) drafts.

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

-- demo_reset (migration 024) + ai_drafts: the same seed, now with the seeded pack drafts.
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
