-- AI audit: one row per LLM call, cache hit, validation reject or fallback (src/lib/server/audit.ts). Idempotent.
-- Kept across db:reset (like ai_usage). No person id column on purpose: actor_role is a role only.
create table if not exists ai_calls (
  id text primary key,
  at timestamptz not null default now(),
  feature text not null check (feature in ('assistant', 'helpdesk', 'agent_run', 'agent_draft', 'quiz_gen', 'summary', 'insight',
                                           'attention', 'expectations', 'content_gaps', 'review_pack')),
  model text,
  prompt_version text not null,
  latency_ms int not null default 0,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cache_hit boolean not null default false,
  outcome text not null check (outcome in ('ok', 'validated_reject', 'fallback', 'error')),
  reject_reason text,
  fallback_reason text,
  run_id text,
  actor_role text not null check (actor_role in ('joiner', 'manager', 'hr', 'system')),
  input_preview text check (input_preview is null or char_length(input_preview) <= 300),
  output_preview text check (output_preview is null or char_length(output_preview) <= 300)
);
create index if not exists ai_calls_at_idx on ai_calls (at desc);
create index if not exists ai_calls_run_idx on ai_calls (run_id) where run_id is not null;
alter table ai_calls enable row level security;
revoke all on ai_calls from anon, authenticated;
