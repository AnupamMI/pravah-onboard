-- Nightly demo reset (Vercel cron → /api/cron/demo-reset). The same reset as `npm run db:reset` for the demo data, as
-- ONE transaction: every demo table is emptied and reloaded from the seed the server sends (src/data/seedPayload.ts,
-- built from src/data/seed.ts — the same source as supabase/seed.sql). Like db:reset it keeps quiz_cache,
-- scenario_bank, ai_cache, ai_usage and ai_calls (AI output, real quota use, the AI audit), puts the scenario bank's
-- review state back to the seed approval and keeps a person's own review decision.
-- TRUNCATE (not DELETE) so the append-only trigger on events, which blocks row deletes, still holds for everything else.
-- Service role only: anon / authenticated can't run either function.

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
