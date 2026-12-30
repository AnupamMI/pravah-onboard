-- Meetings: a new kind, buddy_coffee (one upcoming 30-minute coffee per buddy–joiner pair in the seed).
-- Additive: only the kind check is widened; no row is changed. Idempotent.
alter table meetings drop constraint if exists meetings_kind_check;
alter table meetings add constraint meetings_kind_check
  check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'buddy_coffee', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90'));
