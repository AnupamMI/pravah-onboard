-- Scenario bank: AI reviewer pass (scenario:warm). A second model call per scenario: pass / fail + one line why.
-- A fail sends the scenario back to draft (never shown to joiners) with the reason HR sees. Idempotent.
alter table scenario_bank add column if not exists ai_review text check (ai_review in ('pass', 'fail'));
alter table scenario_bank add column if not exists ai_review_reason text check (ai_review_reason is null or char_length(ai_review_reason) <= 300);
alter table scenario_bank add column if not exists ai_reviewed_at timestamptz;
alter table scenario_bank add column if not exists ai_review_model text;
