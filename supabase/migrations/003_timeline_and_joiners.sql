-- Step 6: time-travel stamps and the "Add new joiner" form. Idempotent, non-destructive.
alter table employees add column if not exists demo_added boolean not null default false;
alter table tasks add column if not exists adapted_on date;
alter table tasks add column if not exists adapted_prev jsonb;
alter table nudges add column if not exists created_on date;
alter table events add column if not exists on_date date;
