-- Step 5 (agent team). Idempotent, non-destructive: brings an existing database up to schema.sql.
alter table nudges add column if not exists recipient_id text;
alter table nudges add column if not exists summary text not null default '';
alter table nudges add column if not exists draft_source text not null default 'template';
alter table nudges add column if not exists run_id text;
alter table nudges add column if not exists decided_at timestamptz;
alter table nudges add column if not exists decided_on date;
alter table nudges add column if not exists dismiss_reason text;
alter table nudges add column if not exists updated_at timestamptz not null default now();
do $$ begin
  alter table nudges add constraint nudges_draft_source_check check (draft_source in ('template', 'llm', 'edited'));
exception when duplicate_object then null; end $$;
alter table tasks add column if not exists adapted_note text;
