-- Outcome-learning honesty (src/lib/learning.ts). Additive and idempotent:
--   nudges.reject_reason      the one-click reason a person gave for saying no to a proposal (optional in the UI; the
--                             server stores "other" when none is picked). Only "wrong_recommendation" counts against
--                             the strategy; the others are recorded at 0. Written by server routes only (decide_nudge).
--   reward_events.options     a choice's log: every strategy with its chance of being chosen ([{arm, p}])
--   reward_events.propensity  the chosen strategy's chance (Thompson sampling; 1 when nothing was left to chance, as
--                             for the at-risk intervention, which never explores). Logged so the policy can be
--                             evaluated offline later (inverse propensity scoring).
--   reward_events.window_end  the last day of the choice's outcome window (3 working days)
-- The new columns follow their tables' rules: readable as the rows already are, written only by the service role.

alter table nudges add column if not exists reject_reason text;
alter table nudges drop constraint if exists nudges_reject_reason_check;
alter table nudges add constraint nudges_reject_reason_check
  check (reject_reason is null or reject_reason in ('wrong_recommendation', 'person_unavailable', 'policy_timing', 'already_handled', 'other'));

alter table reward_events add column if not exists options jsonb;
alter table reward_events add column if not exists propensity numeric;
alter table reward_events add column if not exists window_end date;
alter table reward_events drop constraint if exists reward_events_propensity_check;
alter table reward_events add constraint reward_events_propensity_check check (propensity is null or (propensity >= 0 and propensity <= 1));

-- Internal: apply a partial patch to one proposal (only the keys present change) — now with reject_reason.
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
    reject_reason    = case when p_patch ? 'reject_reason'    then n.reject_reason    else t.reject_reason end,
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
revoke all on function _nudge_patch(text, jsonb) from public, anon, authenticated;
grant execute on function _nudge_patch(text, jsonb) to service_role;
