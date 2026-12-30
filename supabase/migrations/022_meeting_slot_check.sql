-- Meetings: approving a reschedule re-checks the new time inside the transaction (idempotent; replaces one function,
-- adds one helper; no table or data is changed).
--   _meeting_slot_free   raises P0409 "slot no longer free" if moving the meeting to the patch's time would double-book
--                        any of its attendees with another active meeting. A transaction-level advisory lock makes two
--                        concurrent approvals into the same slot run one after the other, so the second one sees the
--                        first and is refused.
--   decide_reschedule    now calls it before the meeting is moved (nothing is written if the slot is taken).

create or replace function _meeting_slot_free(p_id text, p_patch jsonb) returns void language plpgsql as $$
declare m meetings; clash text;
begin
  if not (p_patch ? 'date') then return; end if;
  perform pg_advisory_xact_lock(hashtext('meetings.reschedule'));
  select * into m from meetings where id = p_id;
  select o.id into clash from meetings o
   where o.id <> p_id and o.status in ('scheduled', 'postponed')
     and o.date = (p_patch->>'date')::date
     and o.start_time < p_patch->>'end_time' and p_patch->>'start_time' < o.end_time
     and o.attendee_ids && m.attendee_ids
   limit 1;
  if clash is not null then
    raise exception using errcode = 'P0409', message = format('conflict: slot no longer free (%s)', clash);
  end if;
end $$;

create or replace function decide_reschedule(
  p_nudge_id text, p_expected_status text, p_patch jsonb, p_task_updates jsonb, p_events jsonb,
  p_meeting_id text, p_meeting_expected jsonb, p_meeting_patch jsonb
) returns void language plpgsql as $$
begin
  perform _meeting_expect(p_meeting_id, p_meeting_expected);
  perform _meeting_slot_free(p_meeting_id, p_meeting_patch);
  perform decide_nudge(p_nudge_id, p_expected_status, p_patch, '[]'::jsonb, p_task_updates, p_events, null);
  perform _meeting_patch(p_meeting_id, p_meeting_patch);
end $$;

revoke all on function _meeting_slot_free(text, jsonb) from public, anon, authenticated;
grant execute on function _meeting_slot_free(text, jsonb) to service_role;
revoke all on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function decide_reschedule(text, text, jsonb, jsonb, jsonb, text, jsonb, jsonb) to service_role;
