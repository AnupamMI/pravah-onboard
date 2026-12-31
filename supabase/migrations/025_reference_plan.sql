-- AceVector's reference 90-day plan (src/data/plan.ts):
--   * KRA is confirmed by the joiner: a new evidence rule, joiner_confirm (the manager marks it done, the joiner
--     confirms). The verify checks on template_activities and tasks are widened, and the KRA rows switch to it.
--   * The Week-4 cohort (CEO & Unscripted) is a meeting on the calendar: a new meeting kind, cohort.
-- The activity texts and the Day-90 milestone's name come with the seed (db:reset and the nightly reset reload the
-- templates). Additive and idempotent: no row is removed, nothing else changes.
alter table template_activities drop constraint if exists template_activities_verify_check;
alter table template_activities add constraint template_activities_verify_check
  check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify', 'joiner_confirm'));
alter table tasks drop constraint if exists tasks_verify_check;
alter table tasks add constraint tasks_verify_check
  check (verify in ('none', 'quiz', 'quiz_ack', 'confirm', 'hr_verify', 'joiner_confirm'));
update template_activities set verify = 'joiner_confirm' where id like '%\_\_kra' and verify = 'confirm';
update tasks set verify = 'joiner_confirm' where activity_id like '%\_\_kra' and verify = 'confirm';

alter table meetings drop constraint if exists meetings_kind_check;
alter table meetings add constraint meetings_kind_check
  check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'buddy_coffee', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90', 'cohort'));
