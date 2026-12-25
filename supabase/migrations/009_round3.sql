-- Round 3: expectation check, survey cadence, belonging, onboarding pods. Idempotent.
alter table feedback drop constraint if exists feedback_kind_check;
alter table feedback add constraint feedback_kind_check check (kind in ('manager_note', 'buddy_note', 'day30_survey', 'day90_survey',
                                                                       'expectations', 'success_measures', 'week1_checkin', 'day60_survey'));
alter table feedback add column if not exists answers jsonb;
alter table pulses add column if not exists help boolean;

create table if not exists pod_members (
  id text primary key references employees(id) on delete cascade,
  employee_id text not null unique references employees(id) on delete cascade,
  pod_id text not null,
  opted_out boolean not null default false,
  assigned_by text
);
alter table pod_members enable row level security;
revoke all on pod_members from anon, authenticated;
