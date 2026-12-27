-- Atomic writes, part 2 (idempotent: create or replace): knowledge-check submission and agent-run results.
-- Same pattern as 010: one transaction, row locks, status checks (SQLSTATE P0409 → HTTP 409 / re-plan), all or nothing.

-- _task_patch also covers the 1:1 prompt columns a passed knowledge check sets.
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
    adapted_prev = case when p_patch ? 'adapted_prev' then r.adapted_prev else t.adapted_prev end,
    talk_prompts = case when p_patch ? 'talk_prompts' then r.talk_prompts else t.talk_prompts end,
    talk_source  = case when p_patch ? 'talk_source'  then r.talk_source  else t.talk_source end,
    discussed_by = case when p_patch ? 'discussed_by' then r.discussed_by else t.discussed_by end,
    discussed_at = case when p_patch ? 'discussed_at' then r.discussed_at else t.discussed_at end
  where t.id = p_id;
  if not found then raise exception using errcode = 'P0002', message = 'task not found: ' || p_id; end if;
end $$;

-- Internal: apply a partial patch to one proposal (only the keys present change).
create or replace function _nudge_patch(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare n nudges;
begin
  n := jsonb_populate_record(null::nudges, p_patch);
  update nudges t set
    status           = case when p_patch ? 'status'           then n.status           else t.status end,
    decided_by       = case when p_patch ? 'decided_by'       then n.decided_by       else t.decided_by end,
    decided_at       = case when p_patch ? 'decided_at'       then n.decided_at       else t.decided_at end,
    decided_on       = case when p_patch ? 'decided_on'       then n.decided_on       else t.decided_on end,
    dismiss_reason   = case when p_patch ? 'dismiss_reason'   then n.dismiss_reason   else t.dismiss_reason end,
    draft_text       = case when p_patch ? 'draft_text'       then n.draft_text       else t.draft_text end,
    draft_source     = case when p_patch ? 'draft_source'     then n.draft_source     else t.draft_source end,
    summary          = case when p_patch ? 'summary'          then n.summary          else t.summary end,
    recipient_role   = case when p_patch ? 'recipient_role'   then n.recipient_role   else t.recipient_role end,
    recipient_id     = case when p_patch ? 'recipient_id'     then n.recipient_id     else t.recipient_id end,
    signals          = case when p_patch ? 'signals'          then n.signals          else t.signals end,
    proposed_changes = case when p_patch ? 'proposed_changes' then n.proposed_changes else t.proposed_changes end,
    run_id           = case when p_patch ? 'run_id'           then n.run_id           else t.run_id end,
    updated_at       = case when p_patch ? 'updated_at'       then n.updated_at       else t.updated_at end
  where t.id = p_id;
end $$;

-- Internal: lock a proposal and check it is still open.
create or replace function _nudge_expect(p_id text, p_expected text) returns text language plpgsql as $$
declare cur text; src text;
begin
  select status, draft_source into cur, src from nudges where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'proposal not found: ' || p_id; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: proposal %s is %s, expected %s', p_id, cur, p_expected);
  end if;
  return src;
end $$;

-- 010's decide_nudge, now using the shared helpers (same behaviour).
create or replace function decide_nudge(
  p_nudge_id text, p_expected_status text, p_patch jsonb,
  p_task_inserts jsonb default '[]'::jsonb, p_task_updates jsonb default '[]'::jsonb, p_events jsonb default '[]'::jsonb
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
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: a planned task already exists';
end $$;

-- 4. Knowledge-check submission: grade the attempt (once), complete the task on a pass, log the attempt.
--    p_task_patch null = a fail (the task isn't touched). The attempt must not be submitted yet.
create or replace function submit_quiz_attempt(
  p_attempt_id text, p_attempt_patch jsonb, p_task_id text, p_task_expected text, p_task_patch jsonb, p_event jsonb
) returns void language plpgsql as $$
declare done timestamptz; a quiz_attempts;
begin
  select submitted_at into done from quiz_attempts where id = p_attempt_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'attempt not found: ' || p_attempt_id; end if;
  if done is not null then raise exception using errcode = 'P0409', message = 'conflict: attempt already submitted'; end if;
  a := jsonb_populate_record(null::quiz_attempts, p_attempt_patch);
  update quiz_attempts set answers = a.answers, score = a.score, passed = a.passed, acknowledged = a.acknowledged,
    duration_s = a.duration_s, submitted_at = a.submitted_at, signals = a.signals
  where id = p_attempt_id;
  if p_task_patch is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
  end if;
  perform _events_append(jsonb_build_array(p_event));
end $$;

-- 5. An agent run's results: close stale proposals, refresh changed ones, insert new ones, append the run's board
--    messages and its event. A proposal a person decided meanwhile, or a new one another run already opened → P0409
--    and nothing is written (the server re-plans from fresh data). A human-edited draft is never overwritten.
--    p_closes / p_updates: [{ "id": ..., "patch": {...} }]
create or replace function agent_write_run(
  p_closes jsonb, p_updates jsonb, p_inserts jsonb, p_messages jsonb, p_events jsonb
) returns void language plpgsql as $$
declare u jsonb; src text;
begin
  for u in select * from jsonb_array_elements(p_closes) loop
    perform _nudge_expect(u->>'id', 'proposed');
    perform _nudge_patch(u->>'id', u->'patch');
  end loop;
  for u in select * from jsonb_array_elements(p_updates) loop
    src := _nudge_expect(u->>'id', 'proposed');
    perform _nudge_patch(u->>'id', case when src = 'edited' then (u->'patch') - 'draft_text' - 'draft_source' else u->'patch' end);
  end loop;
  insert into nudges select * from jsonb_populate_recordset(null::nudges, p_inserts);
  insert into agent_messages (id, run_id, from_agent, to_agent, content, created_at)
  select id, run_id, from_agent, to_agent, content, created_at from jsonb_populate_recordset(null::agent_messages, p_messages);
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: an open proposal with the same key already exists';
end $$;

revoke all on function _nudge_patch(text, jsonb) from public, anon, authenticated;
revoke all on function _nudge_expect(text, text) from public, anon, authenticated;
revoke all on function submit_quiz_attempt(text, jsonb, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function agent_write_run(jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function _task_patch(text, jsonb) from public, anon, authenticated;
revoke all on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function _nudge_patch(text, jsonb) to service_role;
grant execute on function _nudge_expect(text, text) to service_role;
grant execute on function submit_quiz_attempt(text, jsonb, text, text, jsonb, jsonb) to service_role;
grant execute on function agent_write_run(jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function _task_patch(text, jsonb) to service_role;
grant execute on function decide_nudge(text, text, jsonb, jsonb, jsonb, jsonb) to service_role;
