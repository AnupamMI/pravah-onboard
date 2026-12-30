-- Per-person and anonymous daily limits as atomic counter rows in ai_usage (same table and key format as the usage
-- counters), so a limit holds across serverless instances. Server only (service role), like ai_usage_bump.
-- Returns the new count, or null when the limit was already reached (nothing is counted then).
create or replace function ai_usage_take(p_day date, p_key text, p_limit int)
returns int language plpgsql as $$
declare n int;
begin
  if p_limit <= 0 then return null; end if;
  insert into ai_usage (id, day, key, calls) values (p_day::text || '|' || p_key, p_day, p_key, 1)
  on conflict (id) do update set calls = ai_usage.calls + 1 where ai_usage.calls < p_limit
  returning calls into n;
  return n;
end $$;
revoke all on function ai_usage_take(date, text, int) from public, anon, authenticated;
