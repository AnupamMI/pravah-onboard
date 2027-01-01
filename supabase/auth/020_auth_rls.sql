-- Real login + per-role database security (branch feat/auth-rls; NOT applied to the live database).
-- Deliberately outside supabase/migrations/: `npm run db:migrate` must never apply it by accident. Apply it by hand
-- (Supabase SQL Editor) as step 5 of docs/SECURITY.md › "Switching on real login: what changes".
-- Needs supabase/migrations/021–030 applied first (meetings, app_settings, ai_drafts, past_cohort, learning_plans,
-- reward_events, hrms_events, ai_briefs, cohort_questions, doc_summaries; 030 adds columns only: nudges.reject_reason
-- and reward_events.options / propensity / window_end).
-- Apply only after DEMO_MODE=false is deployed and Supabase Auth is configured (same section, steps 1-4): it removes every
-- anon read, so the public demo's browser reads and Realtime stop working for signed-out visitors.
--
-- 1. employees.auth_user_id links a Supabase Auth user to the HRMS record (set by the server on first login when the
--    verified email matches). Role and team always come from this table, never from the client.
-- 2. Every SELECT policy is keyed to auth.uid() through three SECURITY DEFINER helpers (they read employees without
--    RLS, so policies on employees don't recurse):
--      joiner  → only their own rows (tasks, feedback about them, pulses, quiz attempts, letters, their nudges)
--      manager → their joiners' rows (+ tasks they own)
--      buddy   → their buddy joiners' rows (+ tasks they own) — but only the buddy notes they wrote themselves, no
--                pulses (the pulse card promises "Your manager and People Partner see it") and no knowledge-check
--                attempts: the same rule as /api/state (src/lib/snapshotScope.ts)
--      hr      → everything
--    meetings: a joiner those they attend; a manager their joiners' + those they attend; a buddy those they attend +
--    their buddy joiners' buddy lunches only; HR all (the app's rule: canSeeMeeting in src/lib/meetings.ts).
-- 3. anon reads nothing. authenticated may only SELECT, and only what the policies allow. Writes stay in the server
--    routes (service role, which bypasses RLS) — no INSERT / UPDATE / DELETE policy exists for anyone.
-- 4. Sensitive tables stay server-only (RLS on, no grant, no policy): quiz_cache, scenario_bank, anon_questions,
--    ai_usage, ai_cache, ai_calls, pod_members, exits, exit_surveys, relocations, arrival_checkins, policy_versions,
--    prejoin_documents, circle_*. Correct answers in quiz_attempts stay hidden (column grant without them).
-- 5. Tables from migrations 025–029 (section at the end): pre-joining drafts and learning plans by role; the past
--    cohort, outcome-learning rewards, HRMS events and the CEO cohort's anonymous questions HR-only; morning briefs
--    their own person; skip-level talking points the skip-level manager and HR only; document summaries every
--    signed-in person. Writes stay in the server routes, as everywhere.
-- 6. Migration 030's columns follow their tables (table-wide grants, so no new policy): the reason a person gave for
--    saying no to a proposal is readable by whoever may read that proposal; the probability log (each strategy's
--    chance) HR-only, like the rewards. Written only by the server: decide_nudge / _nudge_patch are service-role only.

alter table employees add column if not exists auth_user_id uuid unique;

create or replace function app_employee_id() returns text language sql stable security definer set search_path = public as $$
  select id from employees where auth_user_id = auth.uid()
$$;

create or replace function app_role() returns text language sql stable security definer set search_path = public as $$
  select role from employees where auth_user_id = auth.uid()
$$;

-- May the signed-in person see rows about employee `emp`?
create or replace function app_can_see(emp text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case me.role
      when 'hr' then true
      when 'joiner' then emp = me.id
      when 'manager' then emp = me.id or exists (select 1 from employees e where e.id = emp and e.manager_id = me.id)
      when 'buddy' then emp = me.id or exists (select 1 from employees e where e.id = emp and e.buddy_id = me.id)
      else false
    end
    from employees me where me.auth_user_id = auth.uid()
  ), false)
$$;

-- Is `emp` the signed-in person's own manager or buddy (a joiner needs their names)?
create or replace function app_is_contact(emp text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees me where me.auth_user_id = auth.uid() and emp in (me.manager_id, me.buddy_id))
$$;

revoke all on function app_employee_id(), app_role(), app_can_see(text), app_is_contact(text) from public, anon;
grant execute on function app_employee_id(), app_role(), app_can_see(text), app_is_contact(text) to authenticated, service_role;

-- Remove the demo's broad read policies and every anon read.
do $$
declare t text;
begin
  foreach t in array array['employees', 'journey_templates', 'template_activities', 'tasks', 'feedback', 'nudges',
                           'agent_messages', 'events', 'documents', 'app_clock', 'pulses', 'meetings', 'app_settings',
                           'ai_drafts', 'past_cohort', 'learning_plans', 'reward_events'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
  end loop;
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon', t);
    execute format('revoke insert, update, delete, truncate on %I from authenticated', t);
  end loop;
end $$;

-- People: yourself, the people you may see, your own manager and buddy, and staff (managers, buddies, HR) — the
-- company directory. Joiners don't see other joiners. auth_user_id is never readable (column grant).
grant select (id, name, department, designation, manager_id, buddy_id, joining_date, role, email, demo_added) on employees to authenticated;
create policy employees_by_role on employees for select to authenticated using (
  app_can_see(id) or app_is_contact(id) or (role in ('manager', 'buddy', 'hr') and app_employee_id() is not null)
);

-- Shared reference data: every signed-in person.
grant select on journey_templates, template_activities, documents, app_clock to authenticated;
create policy journey_templates_signed_in on journey_templates for select to authenticated using (app_employee_id() is not null);
create policy template_activities_signed_in on template_activities for select to authenticated using (app_employee_id() is not null);
create policy documents_signed_in on documents for select to authenticated using (app_employee_id() is not null);
create policy app_clock_signed_in on app_clock for select to authenticated using (app_employee_id() is not null);
-- HR's Autopilot switch: every signed-in person may read it; nobody writes it directly (not even HR) — the server
-- writes it with the service role after checking the session's employee is HR (src/lib/server/autopilot.ts).
grant select on app_settings to authenticated;
create policy app_settings_signed_in on app_settings for select to authenticated using (app_employee_id() is not null);

-- Rows about a person.
grant select on tasks, feedback, pulses to authenticated;
create policy tasks_by_role on tasks for select to authenticated using (app_can_see(employee_id) or owner_id = app_employee_id());
-- Feedback: a buddy reads only the buddy notes they wrote about their own buddy joiners; everyone else by app_can_see.
create policy feedback_by_role on feedback for select to authenticated using (
  app_can_see(employee_id) and (app_role() <> 'buddy' or (kind = 'buddy_note' and author_id = app_employee_id()))
);
-- Pulses: the joiner, their manager and HR — not the buddy (same rule as /api/state, src/lib/snapshotScope.ts).
create policy pulses_by_role on pulses for select to authenticated using (app_can_see(employee_id) and app_role() <> 'buddy');

-- Knowledge-check attempts: scores only — questions and answers (the answer key) are never readable.
grant select (id, task_id, employee_id, doc_ids, score, total, passed, acknowledged, source, duration_s, reflection, started_at, submitted_at, on_date, signals) on quiz_attempts to authenticated;
create policy quiz_attempts_by_role on quiz_attempts for select to authenticated using (app_can_see(employee_id) and app_role() <> 'buddy');

-- Letters: the joiner's own, and HR.
grant select on issued_documents to authenticated;
create policy issued_documents_own on issued_documents for select to authenticated using (employee_id = app_employee_id() or app_role() = 'hr');

-- Proposals: a joiner only those addressed to them about themselves (never ones to their manager or HR about them);
-- a manager their joiners'; HR all. Buddies see none (as in the app).
grant select on nudges to authenticated;
create policy nudges_by_role on nudges for select to authenticated using (
  case app_role()
    when 'hr' then true
    when 'manager' then app_can_see(employee_id)
    when 'joiner' then employee_id = app_employee_id() and (recipient_id = app_employee_id() or (recipient_role = 'joiner' and recipient_id is null))
    else false
  end
);

-- Agent messages and the activity log: HR only, directly. Everyone else gets their scoped view through the server
-- (/api/state filters them per person — src/lib/snapshotScope.ts, src/lib/eventScope.ts).
grant select on agent_messages, events to authenticated;
create policy agent_messages_hr on agent_messages for select to authenticated using (app_role() = 'hr');
create policy events_hr on events for select to authenticated using (app_role() = 'hr');

-- Meetings (same rule as the app's canSeeMeeting): everyone the meetings they attend; a manager also all their
-- joiners' (app_can_see); a buddy also their buddy joiners' buddy lunches — never the manager's 1:1s or HR check-ins
-- they aren't in; HR all (app_can_see is true for HR). Rescheduling stays in the server (decide_reschedule).
grant select on meetings to authenticated;
create policy meetings_by_role on meetings for select to authenticated using (
  app_employee_id() = any (attendee_ids)
  or (app_role() in ('manager', 'hr') and app_can_see(joiner_id))
  or (app_role() = 'buddy' and kind = 'buddy_lunch' and app_can_see(joiner_id))
);

-- ---------------------------------------------------------------------------------------------------------------
-- Tables from migrations 025–029. Same model: SELECT only, keyed to the session's employee; no write policy, no
-- write grant — the server routes write with the service role after their own checks.

-- Pre-joining drafts (026): HR and the joiner's manager all of them (they edit and approve); the joiner only what has
-- reached them — the welcome email once sent, the KRAs once their manager approved them (same rule as listPack in
-- src/lib/server/prejoinPack.ts). A buddy none.
grant select on ai_drafts to authenticated;
create policy ai_drafts_by_role on ai_drafts for select to authenticated using (
  case app_role()
    when 'hr' then true
    when 'manager' then app_can_see(joiner_id)
    when 'joiner' then joiner_id = app_employee_id() and ((kind = 'welcome_email' and status = 'sent') or (kind = 'kra' and status = 'approved'))
    else false
  end
);

-- AI learning plans (027): the joiner, their manager and HR; not the buddy. The check's questions (with the answer
-- key) and the reviewer's verdict stay server-side (column grant without them).
grant select (id, joiner_id, doc_id, topics, practice, generated_by, model, saved, created_by, created_at) on learning_plans to authenticated;
create policy learning_plans_by_role on learning_plans for select to authenticated using (app_can_see(joiner_id) and app_role() <> 'buddy');

-- The past cohort's onboarding records and scores (027), outcome-learning choices and rewards (028) and HRMS
-- new-hire events (029): HR only. A manager or joiner gets the mentor's name and role through the server, never scores.
grant select on past_cohort, reward_events, hrms_events to authenticated;
create policy past_cohort_hr on past_cohort for select to authenticated using (app_role() = 'hr');
create policy reward_events_hr on reward_events for select to authenticated using (app_role() = 'hr');
create policy hrms_events_hr on hrms_events for select to authenticated using (app_role() = 'hr');

-- CEO cohort questions (029): anonymous by design — the table has no person column, and the server stores no event
-- for a question. Only HR (who runs the session for the CEO) reads them; joiners never read each other's.
grant select on cohort_questions to authenticated;
create policy cohort_questions_hr on cohort_questions for select to authenticated using (app_role() = 'hr');

-- Skip-level manager of a joiner: their manager's manager in the fictional org chart (src/data/skipLevel.ts — keep
-- the two in step; src/lib/rls.test.ts checks they match).
create or replace function app_skip_level_of(joiner text) returns text language sql stable security definer set search_path = public as $$
  select m.skip from employees e
  join (values ('emp_neha', 'emp_rahul'), ('emp_rahul', 'emp_kavya'), ('emp_ananya', 'emp_kavya'), ('emp_vikram', 'emp_kavya')) as m(manager, skip)
    on m.manager = e.manager_id
  where e.id = joiner
$$;
revoke all on function app_skip_level_of(text) from public, anon;
grant execute on function app_skip_level_of(text) to authenticated, service_role;

-- Briefs (029): a morning brief only its own person; skip-level talking points only the joiner's skip-level manager
-- and HR — never the joiner or their direct manager; the CEO cohort's themes HR only.
grant select on ai_briefs to authenticated;
create policy ai_briefs_by_role on ai_briefs for select to authenticated using (
  case kind
    when 'morning' then subject_id = app_employee_id()
    when 'skip_level' then app_role() = 'hr' or (app_employee_id() is not null and app_skip_level_of(subject_id) = app_employee_id())
    else app_role() = 'hr'
  end
);

-- Document summaries (029): shared reference data, like documents.
grant select on doc_summaries to authenticated;
create policy doc_summaries_signed_in on doc_summaries for select to authenticated using (app_employee_id() is not null);
