-- Exit flow: joiners who don't join, or leave during their first 90 days. Idempotent.
-- Same atomic pattern as 010/011: one transaction, row locks, status checks (SQLSTATE P0409 → HTTP 409), all or nothing.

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
