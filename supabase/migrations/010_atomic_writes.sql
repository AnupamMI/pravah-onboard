-- Atomic writes + optimistic concurrency (idempotent: create or replace).
-- Each function runs in ONE transaction: it locks the row it changes, checks that its status is still what the
-- caller read (else raises SQLSTATE P0409 "conflict" → HTTP 409), writes the row(s) and appends the events row(s).
-- Either everything is written or nothing is. Only the service role (server code) may call them.

-- Internal: apply a partial patch to one task (only the keys present in p_patch change).
create or replace function _task_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare r tasks;
begin
  r := jsonb_populate_record(null::tasks, p_patch);
  update tasks t set
    status       = case when p_patch ? 'status'       then r.status       else t.status end,
    completed_at = case when p_patch ? 'completed_at' then r.completed_at else t.completed_at end,
    updated_by   = case when p_patch ? 'updated_by'   then r.updated_by   else t.updated_by end,
    verified_by  = case when p_patch ? 'verified_by'  then r.verified_by  else t.verified_by end,
    verified_at  = case when p_patch ? 'verified_at'  then r.verified_at  else t.verified_at end,
    start_date   = case when p_patch ? 'start_date'   then r.start_date   else t.start_date end,
    due_date     = case when p_patch ? 'due_date'     then r.due_date     else t.due_date end,
    origin       = case when p_patch ? 'origin'       then r.origin       else t.origin end,
    adapted_note = case when p_patch ? 'adapted_note' then r.adapted_note else t.adapted_note end,
    adapted_on   = case when p_patch ? 'adapted_on'   then r.adapted_on   else t.adapted_on end,
    adapted_prev = case when p_patch ? 'adapted_prev' then r.adapted_prev else t.adapted_prev end
  where t.id = p_id;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
end $$;

-- Internal: append events rows (id and at come from the column defaults).
create or replace function _events_append(p_events jsonb) returns void language sql as $$
  insert into events (actor, action, entity, entity_id, before, after, source, on_date)
  select actor, action, entity, entity_id, before, after, source, on_date
  from jsonb_populate_recordset(null::events, p_events);
$$;

-- Internal: lock a task and check its status.
create or replace function _task_expect(p_id text, p_expected text) returns void language plpgsql as $$
declare cur text;
begin
  select status into cur from tasks where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: task %s is %s, expected %s', p_id, cur, p_expected);
  end if;
end $$;

-- 1. Task status change + its event.
create or replace function update_task_status(p_task_id text, p_expected_status text, p_patch jsonb, p_event jsonb)
returns void language plpgsql as $$
begin
  perform _task_expect(p_task_id, p_expected_status);
  perform _task_patch(p_task_id, p_patch);
  perform _events_append(jsonb_build_array(p_event));
end $$;

-- 2. Feedback row + its event; optionally "once per joiner" (check-ins), and the survey task it completes.
create or replace function add_feedback_atomic(
  p_feedback jsonb, p_event jsonb,
  p_once_until date default null,
  p_task_id text default null, p_task_expected text default null, p_task_patch jsonb default null, p_task_event jsonb default null
) returns void language plpgsql as $$
declare f feedback;
begin
  f := jsonb_populate_record(null::feedback, p_feedback);
  if p_once_until is not null then
    -- Serialise concurrent submissions for the same joiner + kind, then check none exists yet.
    perform pg_advisory_xact_lock(hashtext('feedback:' || f.employee_id || ':' || f.kind));
    if exists (select 1 from feedback where employee_id = f.employee_id and kind = f.kind and created_at::date <= p_once_until) then
      raise exception using errcode = 'P0409', message = 'conflict: already answered';
    end if;
  end if;
  insert into feedback (id, employee_id, author_id, kind, rating, text, answers, created_at)
  values (f.id, f.employee_id, f.author_id, f.kind, f.rating, coalesce(f.text, ''), f.answers, f.created_at);
  perform _events_append(jsonb_build_array(p_event));
  if p_task_id is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
    perform _events_append(jsonb_build_array(p_task_event));
  end if;
end $$;

-- 3. Approval decision: nudge status/draft + plan-change task inserts and moves + all their events.
--    p_task_updates: [{ "id": ..., "expected_status": ..., "patch": {...} }]
create or replace function decide_nudge(
  p_nudge_id text, p_expected_status text, p_patch jsonb,
  p_task_inserts jsonb default '[]'::jsonb, p_task_updates jsonb default '[]'::jsonb, p_events jsonb default '[]'::jsonb
) returns void language plpgsql as $$
declare cur text; n nudges; u jsonb;
begin
  select status into cur from nudges where id = p_nudge_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'proposal not found: ' || p_nudge_id; end if;
  if cur is distinct from p_expected_status then
    raise exception using errcode = 'P0409', message = format('conflict: proposal %s is %s, expected %s', p_nudge_id, cur, p_expected_status);
  end if;
  n := jsonb_populate_record(null::nudges, p_patch);
  update nudges t set
    status         = case when p_patch ? 'status'         then n.status         else t.status end,
    decided_by     = case when p_patch ? 'decided_by'     then n.decided_by     else t.decided_by end,
    decided_at     = case when p_patch ? 'decided_at'     then n.decided_at     else t.decided_at end,
    decided_on     = case when p_patch ? 'decided_on'     then n.decided_on     else t.decided_on end,
    dismiss_reason = case when p_patch ? 'dismiss_reason' then n.dismiss_reason else t.dismiss_reason end,
    draft_text     = case when p_patch ? 'draft_text'     then n.draft_text     else t.draft_text end,
    draft_source   = case when p_patch ? 'draft_source'   then n.draft_source   else t.draft_source end,
    updated_at     = case when p_patch ? 'updated_at'     then n.updated_at     else t.updated_at end
  where t.id = p_nudge_id;
  -- New tasks: every column comes from the row the server built (plan inserts are complete rows).
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: a planned task already exists';
end $$;

-- Server code only.
revoke all on function _task_patch(text, jsonb) from public, anon, authenticated;
revoke all on function _events_append(jsonb) from public, anon, authenticated;
revoke all on function _task_expect(text, text) from public, anon, authenticated;
revoke all on function update_task_status(text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function add_feedback_atomic(jsonb, jsonb, date, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function update_task_status(text, text, jsonb, jsonb) to service_role;
grant execute on function add_feedback_atomic(jsonb, jsonb, date, text, text, jsonb, jsonb) to service_role;
grant execute on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function _task_patch(text, jsonb) to service_role;
grant execute on function _events_append(jsonb) to service_role;
grant execute on function _task_expect(text, text) to service_role;
