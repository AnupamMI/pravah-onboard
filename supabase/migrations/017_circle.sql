-- 017: Joiner Circle — opt-in profiles, commute-buddy intros, flat/PG board, cohort threads, reports.
-- All server-only (RLS on, no anon/authenticated access): the API decides who sees what. Never in the snapshot.
-- Area level only: there is no column for an address, a location or a phone number.

create table if not exists circle_profiles (
  employee_id text primary key references employees(id) on delete cascade,
  opted_in boolean not null default false,
  area_id text,
  area_text text check (area_text is null or char_length(area_text) between 2 and 60),
  commute_mode text check (commute_mode is null or commute_mode in ('metro', 'bus', 'office_cab', 'auto_cab', 'two_wheeler', 'car', 'walk_cycle')),
  hometown text check (hometown is null or char_length(hometown) between 2 and 60),
  interests text[] not null default '{}',
  updated_on date not null
);

create table if not exists circle_intros (
  id text primary key,
  from_id text not null references employees(id) on delete cascade,
  to_id text not null references employees(id) on delete cascade,
  reason text not null check (char_length(reason) <= 80),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'ignored')),
  created_on date not null,
  decided_on date,
  unique (from_id, to_id),
  check (from_id <> to_id)
);

create table if not exists circle_posts (
  id text primary key,
  kind text not null check (kind in ('flat', 'thread', 'reply')),
  cohort text,
  parent_id text references circle_posts(id) on delete cascade,
  author_id text not null references employees(id) on delete cascade,
  title text check (title is null or char_length(title) between 3 and 120),
  body text not null check (char_length(body) between 3 and 1000),
  created_on date not null,
  expires_on date,
  status text not null default 'visible' check (status in ('visible', 'hidden', 'held', 'ic_routed')),
  screen text not null,
  hidden_by text,
  hidden_reason text check (hidden_reason is null or char_length(hidden_reason) <= 120),
  reports int not null default 0,
  board_queue text[] not null default '{}'
);
create index if not exists circle_posts_parent on circle_posts(parent_id);

create table if not exists circle_reports (
  post_id text not null references circle_posts(id) on delete cascade,
  reporter_id text not null references employees(id) on delete cascade,
  created_on date not null,
  primary key (post_id, reporter_id)
);

alter table circle_profiles enable row level security;
alter table circle_intros enable row level security;
alter table circle_posts enable row level security;
alter table circle_reports enable row level security;
revoke all on circle_profiles, circle_intros, circle_posts, circle_reports from anon, authenticated;
grant all on circle_profiles, circle_intros, circle_posts, circle_reports to service_role;

-- One write + its event, atomically. p_op: profile | intro_new | intro_decide | post | report | moderate.
-- A stale or duplicate write raises P0409 (conflict) and nothing is written.
create or replace function circle_write(p_op text, p_row jsonb, p_expected text, p_event jsonb)
returns void language plpgsql as $$
declare n int;
begin
  if p_op = 'profile' then
    insert into circle_profiles select * from jsonb_populate_record(null::circle_profiles, p_row)
    on conflict (employee_id) do update set opted_in = excluded.opted_in, area_id = excluded.area_id, area_text = excluded.area_text,
      commute_mode = excluded.commute_mode, hometown = excluded.hometown, interests = excluded.interests, updated_on = excluded.updated_on;
  elsif p_op = 'intro_new' then
    insert into circle_intros select * from jsonb_populate_record(null::circle_intros, p_row);
  elsif p_op = 'intro_decide' then
    update circle_intros set status = p_row->>'status', decided_on = (p_row->>'decided_on')::date
      where id = p_row->>'id' and status = p_expected;
    get diagnostics n = row_count;
    if n = 0 then raise exception using errcode = 'P0409', message = 'conflict: this intro was already answered'; end if;
  elsif p_op = 'post' then
    insert into circle_posts select * from jsonb_populate_record(null::circle_posts, p_row);
  elsif p_op = 'report' then
    insert into circle_reports values (p_row->>'post_id', p_row->>'reporter_id', (p_row->>'created_on')::date);
    update circle_posts set reports = reports + 1,
      status = case when status = 'visible' then 'hidden' else status end,
      hidden_reason = case when status = 'visible' then p_row->>'hidden_reason' else hidden_reason end,
      board_queue = board_queue || array[p_row->>'board_line']
      where id = p_row->>'post_id';
  elsif p_op = 'moderate' then
    update circle_posts set status = p_row->>'status', hidden_by = p_row->>'hidden_by', hidden_reason = p_row->>'hidden_reason'
      where id = p_row->>'id' and status = p_expected;
    get diagnostics n = row_count;
    if n = 0 then raise exception using errcode = 'P0409', message = 'conflict: this post was just changed'; end if;
  else
    raise exception 'unknown circle op %', p_op;
  end if;
  perform _events_append(jsonb_build_array(p_event));
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: already done';
end $$;

revoke all on function circle_write(text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function circle_write(text, jsonb, text, jsonb) to service_role;
