-- Arrival & relocation support. relocations: the joiner's pre-joining answers (city, relocating, rough commute).
-- arrival_checkins: SIMULATED daily check-in times (in real life: the HRMS, e.g. Keka) — no GPS, no location.
-- Both are server only (no anon access): check-in times never reach a browser except the joiner's own.
create table if not exists relocations (
  id text primary key references employees(id) on delete cascade,
  employee_id text not null references employees(id) on delete cascade,
  current_city text not null check (char_length(current_city) between 2 and 60),
  relocating boolean not null,
  commute_minutes int check (commute_minutes is null or commute_minutes between 0 and 240),
  answered_at timestamptz not null default now(),
  check (id = employee_id)
);
create table if not exists arrival_checkins (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  day date not null,
  check_in text not null check (check_in ~ '^[0-2][0-9]:[0-5][0-9]$'),
  source text not null default 'simulated_hrms' check (source = 'simulated_hrms')
);
create index if not exists arrival_checkins_employee on arrival_checkins (employee_id, day);
alter table relocations enable row level security;
alter table arrival_checkins enable row level security;
revoke all on relocations, arrival_checkins from anon, authenticated;
grant all on relocations, arrival_checkins to service_role;
-- Nudges: a plan change may now add the buddy's accommodation call; arrival help is a reminder (kinds unchanged).
