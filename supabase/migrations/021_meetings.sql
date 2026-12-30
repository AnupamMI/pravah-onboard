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
  kind text not null check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90')),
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
