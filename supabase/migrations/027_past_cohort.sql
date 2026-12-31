-- Past-cohort learning (src/lib/pastCohort.ts). Additive and idempotent:
--   past_cohort      Fictional earlier cohort (demo data): 60 past joiners, onboarding behaviour + outcomes only
--                    (no personal attributes). Static reference data: the nightly reset leaves it alone.
--   learning_plans   saved AI learning plans for Job-Specific Training (made on demand; none in the seed)
--   meetings.kind    + 'shadowing' (a manager books role shadowing with a suggested mentor)
--   demo_reset       now also empties learning_plans

create table if not exists past_cohort (
  id text primary key,                         -- pc_NN: NOT one of the current joiners
  name text not null,                          -- only to introduce a mentor; never used in any calculation
  department text not null,
  designation text not null,
  joined_on date not null,
  years_in_role numeric(3,1) not null,
  mentor_opt_in boolean not null default false,
  -- onboarding record
  shadow_done_day int,                         -- journey day shadowing was finished (null = never finished)
  shadowing_days int not null,
  buddy_calls_m1 int not null,
  manager_calls_m1 int not null,
  job_check_first_try boolean not null,
  check_score int not null check (check_score between 0 and 100),
  posh_done_day int not null,
  kra_day int,
  mandatory_done_by_d30 boolean not null,
  -- outcomes
  days_to_go_live int not null,
  review_rating int not null check (review_rating between 1 and 5),
  survey30 int not null check (survey30 between 1 and 5),
  survey90 int not null check (survey90 between 1 and 5),
  retained_12m boolean not null
);
comment on table past_cohort is 'Fictional earlier cohort (demo data). Onboarding behaviour and outcomes only: no age, gender, college or other personal attributes.';
alter table past_cohort enable row level security;
drop policy if exists past_cohort_read on past_cohort;
create policy past_cohort_read on past_cohort for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on past_cohort from anon, authenticated;
grant all on past_cohort to service_role;

create table if not exists learning_plans (
  id text primary key,                         -- lp_<joiner>: one saved plan per joiner
  joiner_id text not null references employees(id) on delete cascade,
  doc_id text not null,                        -- the approved department learning path it was built from
  topics jsonb not null,
  questions jsonb not null,                    -- the short check (answers stay server-side)
  practice jsonb not null default '[]',        -- steps from the past cohort, each with its source pattern
  generated_by text not null check (generated_by in ('llm', 'rules')),
  model text,
  review jsonb,                                -- the second model's verdict on the check
  saved boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);
alter table learning_plans enable row level security;
drop policy if exists learning_plans_read on learning_plans;
create policy learning_plans_read on learning_plans for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on learning_plans from anon, authenticated;
grant all on learning_plans to service_role;

alter table meetings drop constraint if exists meetings_kind_check;
alter table meetings add constraint meetings_kind_check
  check (kind in ('hr_session', 'manager_1on1', 'buddy_lunch', 'buddy_coffee', 'team_intro', 'check_in_30', 'check_in_60', 'check_in_90', 'cohort', 'shadowing'));

-- The fictional earlier cohort (src/data/pastCohort.ts, fixed seed): reloaded so this file is the source of truth.
delete from past_cohort;
insert into past_cohort (id, name, department, designation, joined_on, years_in_role, mentor_opt_in, shadow_done_day, shadowing_days, buddy_calls_m1, manager_calls_m1, job_check_first_try, check_score, posh_done_day, kra_day, mandatory_done_by_d30, days_to_go_live, review_rating, survey30, survey90, retained_12m) values
  ('pc_01', 'Aditi Agarwal', 'Technology', 'Software Engineer', '2024-01-01', 2.4, false, 21, 9, 3, 3, true, 100, 9, null, true, 42, 2, 4, 2, true),
  ('pc_02', 'Nikhil Jain', 'Technology', 'Software Engineer', '2025-02-04', 1.6, false, 22, 6, 3, 1, false, 78, 2, 30, true, 45, 3, 4, 3, false),
  ('pc_03', 'Sana Upadhyay', 'Technology', 'Software Engineer', '2024-03-07', 2.7, false, 19, 7, 4, 1, false, 84, 4, 12, false, 34, 3, 2, 3, true),
  ('pc_04', 'Varun Bhatt', 'Technology', 'Software Engineer', '2025-04-10', 1.7, false, null, 1, 4, 4, true, 91, 2, 14, true, 27, 4, 5, 5, true),
  ('pc_05', 'Ritika Lal', 'Technology', 'Software Engineer', '2024-05-13', 1.2, false, null, 3, 1, 3, true, 94, 14, 12, true, 30, 4, 4, 4, true),
  ('pc_06', 'Farhan Vora', 'Technology', 'Software Engineer', '2025-06-16', 1.7, false, 21, 5, 2, 5, false, 65, 15, 13, true, 31, 4, 4, 4, true),
  ('pc_07', 'Anjali Chopra', 'Technology', 'Product Engineer', '2024-07-19', 1.6, false, 18, 10, 4, 3, true, 83, 17, 13, false, 30, 5, 4, 5, true),
  ('pc_08', 'Siddharth Naidu', 'Technology', 'Product Engineer', '2025-08-22', 2.1, true, null, 0, 3, 2, false, 80, 13, 26, false, 41, 2, 4, 3, false),
  ('pc_09', 'Divya Wadhwa', 'Technology', 'Product Engineer', '2024-09-25', 2.3, true, 19, 6, 2, 2, true, 92, 12, 20, true, 26, 5, 4, 5, true),
  ('pc_10', 'Harsh Dutta', 'Technology', 'Product Engineer', '2025-10-01', 2.4, false, 22, 7, 4, 1, false, 60, 15, null, false, 33, 3, 2, 3, true),
  ('pc_11', 'Lavanya Pillai', 'Technology', 'Product Engineer', '2024-11-04', 1.6, false, 23, 5, 4, 3, true, 81, 7, 22, true, 30, 4, 5, 4, true),
  ('pc_12', 'Manav Bose', 'Technology', 'Product Engineer', '2025-12-07', 1.8, true, 22, 5, 4, 2, true, 91, 18, 15, true, 27, 5, 4, 4, true),
  ('pc_13', 'Nandini Fernandes', 'HR', 'Talent Acquisition Associate', '2024-01-10', 2, false, 27, 5, 4, 4, false, 83, 5, 15, true, 34, 3, 3, 3, false),
  ('pc_14', 'Omkar Qureshi', 'HR', 'Talent Acquisition Associate', '2025-02-13', 1.7, false, 25, 10, 0, 1, false, 72, 5, 15, false, 38, 3, 2, 2, true),
  ('pc_15', 'Pallavi Sethi', 'HR', 'Talent Acquisition Associate', '2024-03-16', 2.8, true, null, 3, 3, 4, true, 97, 20, 14, true, 45, 3, 2, 3, true),
  ('pc_16', 'Rajat Ghosh', 'HR', 'Talent Acquisition Associate', '2025-04-19', 2.6, true, null, 0, 0, 1, true, 80, 5, 12, true, 34, 2, 3, 2, false),
  ('pc_17', 'Sakshi Saxena', 'HR', 'Talent Acquisition Associate', '2024-05-22', 1.4, true, 24, 6, 2, 1, true, 84, 20, 16, true, 31, 4, 5, 4, true),
  ('pc_18', 'Tejas Krishnan', 'HR', 'Talent Acquisition Associate', '2025-06-25', 1.7, false, 27, 5, 3, 1, false, 72, 7, 28, false, 31, 4, 4, 4, true),
  ('pc_19', 'Uma Hegde', 'HR', 'People Operations Associate', '2024-07-01', 2.3, true, 32, 8, 1, 4, true, 81, 7, 15, false, 27, 4, 5, 5, true),
  ('pc_20', 'Yash Thakur', 'HR', 'People Operations Associate', '2025-08-04', 2.8, false, 21, 7, 1, 4, true, 94, 14, 12, true, 29, 4, 4, 4, true),
  ('pc_21', 'Zoya Agarwal', 'HR', 'People Operations Associate', '2024-09-07', 1.2, true, null, 2, 0, 1, false, 65, 3, 12, false, 30, 5, 5, 5, true),
  ('pc_22', 'Gaurav Jain', 'HR', 'People Operations Associate', '2025-10-10', 2.5, false, 20, 8, 1, 2, true, 86, 3, 14, false, 45, 2, 3, 2, true),
  ('pc_23', 'Bhavna Upadhyay', 'HR', 'People Operations Associate', '2024-11-13', 1.3, false, null, 1, 1, 1, true, 88, 3, 27, false, 43, 3, 4, 3, true),
  ('pc_24', 'Chirag Bhatt', 'HR', 'People Operations Associate', '2025-12-16', 1.1, true, 27, 8, 4, 5, true, 86, 4, 14, false, 44, 3, 2, 3, true),
  ('pc_25', 'Esha Lal', 'Customer Success', 'CS Associate', '2024-01-19', 1.8, false, 40, 6, 0, 2, false, 72, 5, 14, true, 39, 3, 2, 3, true),
  ('pc_26', 'Hemant Vora', 'Customer Success', 'CS Associate', '2025-02-22', 1.2, false, 19, 7, 2, 1, true, 84, 12, 30, true, 30, 5, 4, 5, true),
  ('pc_27', 'Ira Chopra', 'Customer Success', 'CS Associate', '2024-03-25', 1.3, false, 25, 7, 1, 3, true, 94, 4, 13, false, 29, 4, 4, 5, true),
  ('pc_28', 'Jatin Naidu', 'Customer Success', 'CS Associate', '2025-04-01', 1.2, true, null, 2, 0, 1, false, 62, 16, 26, false, 36, 3, 3, 2, true),
  ('pc_29', 'Kriti Wadhwa', 'Customer Success', 'CS Associate', '2024-05-04', 1.7, false, 24, 7, 2, 1, false, 77, 20, 15, true, 33, 2, 3, 3, false),
  ('pc_30', 'Mohit Dutta', 'Customer Success', 'CS Associate', '2025-06-07', 1.3, true, null, 0, 4, 2, true, 90, 5, 16, true, 36, 2, 2, 3, false),
  ('pc_31', 'Aditi Qureshi', 'Customer Success', 'CS Associate', '2024-07-10', 1.6, false, 18, 10, 1, 5, true, 90, 7, null, true, 27, 4, 5, 4, true),
  ('pc_32', 'Nikhil Sethi', 'Customer Success', 'CS Associate', '2025-08-13', 2.1, true, 31, 7, 0, 2, true, 99, 6, 13, true, 26, 5, 5, 4, true),
  ('pc_33', 'Sana Ghosh', 'Customer Success', 'CS Associate', '2024-09-16', 2.1, true, null, 1, 0, 1, false, 69, 12, 12, true, 38, 2, 3, 2, true),
  ('pc_34', 'Varun Saxena', 'Customer Success', 'CS Associate', '2025-10-19', 2.7, false, null, 2, 1, 1, true, 87, 3, 20, true, 33, 2, 2, 2, true),
  ('pc_35', 'Ritika Krishnan', 'Customer Success', 'CS Associate', '2024-11-22', 2.5, false, 37, 9, 2, 5, true, 91, 4, 13, false, 42, 3, 4, 2, false),
  ('pc_36', 'Farhan Hegde', 'Customer Success', 'CS Associate', '2025-12-25', 2.4, false, 19, 5, 3, 2, false, 60, 9, 21, true, 37, 3, 4, 3, true),
  ('pc_37', 'Anjali Thakur', 'Product', 'Associate Product Manager', '2024-01-01', 1.9, true, 19, 10, 3, 4, true, 85, 2, 29, true, 26, 5, 4, 5, true),
  ('pc_38', 'Siddharth Agarwal', 'Product', 'Associate Product Manager', '2025-02-04', 2.4, true, 24, 9, 3, 2, false, 75, 7, 15, true, 26, 4, 4, 5, true),
  ('pc_39', 'Divya Jain', 'Product', 'Associate Product Manager', '2024-03-07', 2.3, true, 21, 9, 4, 3, true, 92, 7, 12, false, 29, 4, 5, 5, true),
  ('pc_40', 'Harsh Upadhyay', 'Product', 'Associate Product Manager', '2025-04-10', 1.2, true, 22, 9, 0, 4, true, 95, 2, 12, false, 29, 5, 5, 4, true),
  ('pc_41', 'Lavanya Bhatt', 'Product', 'Associate Product Manager', '2024-05-13', 2.5, false, null, 1, 4, 1, true, 86, 6, 21, false, 41, 3, 3, 2, true),
  ('pc_42', 'Manav Lal', 'Product', 'Associate Product Manager', '2025-06-16', 2.5, false, 19, 8, 0, 4, false, 73, 4, 16, true, 31, 4, 4, 4, true),
  ('pc_43', 'Nandini Vora', 'Product', 'Product Manager', '2024-07-19', 1.6, false, 19, 5, 3, 1, false, 75, 3, 15, true, 37, 2, 4, 2, false),
  ('pc_44', 'Omkar Chopra', 'Product', 'Product Manager', '2025-08-22', 2.7, false, null, 0, 1, 5, true, 86, 6, 24, true, 42, 3, 3, 3, true),
  ('pc_45', 'Pallavi Naidu', 'Product', 'Product Manager', '2024-09-25', 2.2, false, 18, 9, 3, 1, true, 82, 4, 12, true, 27, 4, 5, 5, true),
  ('pc_46', 'Rajat Wadhwa', 'Product', 'Product Manager', '2025-10-01', 1.1, false, 33, 5, 0, 5, true, 100, 6, 18, true, 36, 2, 4, 2, true),
  ('pc_47', 'Sakshi Dutta', 'Product', 'Product Manager', '2024-11-04', 1.9, false, 31, 5, 1, 1, true, 94, 7, 16, true, 28, 5, 4, 4, true),
  ('pc_48', 'Tejas Pillai', 'Product', 'Product Manager', '2025-12-07', 1.2, true, 36, 10, 0, 4, false, 71, 5, 14, true, 27, 4, 5, 5, true),
  ('pc_49', 'Uma Bose', 'Operations', 'Operations Associate', '2024-01-10', 2.4, false, 36, 6, 2, 2, true, 80, 2, 12, true, 33, 3, 2, 3, false),
  ('pc_50', 'Yash Fernandes', 'Operations', 'Operations Associate', '2025-02-13', 2.7, false, 25, 6, 3, 1, true, 95, 12, 24, true, 28, 5, 4, 5, true),
  ('pc_51', 'Zoya Qureshi', 'Operations', 'Operations Associate', '2024-03-16', 1.6, false, 36, 5, 2, 1, true, 84, 7, 23, true, 37, 2, 4, 3, true),
  ('pc_52', 'Gaurav Sethi', 'Operations', 'Operations Associate', '2025-04-19', 2.4, false, null, 1, 3, 3, true, 93, 19, 14, true, 30, 4, 4, 5, true),
  ('pc_53', 'Bhavna Ghosh', 'Operations', 'Operations Associate', '2024-05-22', 2.6, false, 34, 5, 3, 2, true, 95, 5, 14, true, 28, 5, 4, 5, true),
  ('pc_54', 'Chirag Saxena', 'Operations', 'Operations Associate', '2025-06-25', 1.1, true, 20, 10, 0, 4, false, 63, 6, 12, true, 28, 5, 4, 4, true),
  ('pc_55', 'Esha Krishnan', 'Operations', 'Operations Associate', '2024-07-01', 1.3, true, 25, 8, 4, 3, false, 77, 20, 23, false, 29, 4, 5, 5, true),
  ('pc_56', 'Hemant Hegde', 'Operations', 'Operations Associate', '2025-08-04', 2.3, false, null, 3, 0, 1, false, 75, 16, 13, true, 36, 3, 4, 2, false),
  ('pc_57', 'Ira Thakur', 'Operations', 'Operations Associate', '2024-09-07', 2.8, false, 37, 10, 1, 5, true, 87, 6, 13, true, 34, 3, 3, 3, true),
  ('pc_58', 'Jatin Agarwal', 'Operations', 'Operations Associate', '2025-10-10', 2.7, true, 22, 8, 3, 1, false, 81, 7, 24, true, 30, 5, 5, 5, true),
  ('pc_59', 'Kriti Jain', 'Operations', 'Operations Associate', '2024-11-13', 1.8, true, 31, 9, 1, 3, true, 82, 6, 18, true, 36, 2, 3, 3, true),
  ('pc_60', 'Mohit Upadhyay', 'Operations', 'Operations Associate', '2025-12-16', 2.6, false, 18, 6, 1, 2, false, 81, 6, 23, false, 36, 2, 3, 3, true);


-- demo_reset (migration 026) + learning_plans emptied: the seed has none.
create or replace function demo_reset(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if p is null or jsonb_typeof(p->'employees') <> 'array' or jsonb_array_length(p->'employees') = 0 or (p->>'today') is null then
    raise exception 'demo_reset: the seed is missing';
  end if;
  truncate learning_plans, ai_drafts, app_settings, meetings, circle_reports, circle_posts, circle_intros, circle_profiles, issued_documents, policy_versions, prejoin_documents,
    arrival_checkins, relocations, exit_surveys, exits, pod_members, pulses, anon_questions, quiz_attempts, agent_messages,
    events, nudges, feedback, tasks, template_activities, journey_templates, documents, employees, app_clock;
  -- Same order as seed.sql: people without their links, then the links, then everything that points at people.
  perform _demo_insert('employees', p->'employees');
  update employees e set manager_id = l->>'manager_id', buddy_id = l->>'buddy_id'
    from jsonb_array_elements(coalesce(p->'links', '[]'::jsonb)) l where e.id = l->>'id';
  foreach t in array array['journey_templates', 'template_activities', 'tasks', 'feedback', 'documents', 'anon_questions',
    'pulses', 'pod_members', 'quiz_attempts', 'relocations', 'arrival_checkins', 'meetings', 'ai_drafts'] loop
    perform _demo_insert(t, p->t);
  end loop;
  insert into app_clock (id, today) values (1, (p->>'today')::date);
  -- Autopilot back to off (migration 024): reviewers always start from the documented state.
  insert into app_settings (id, autopilot) values (1, false);
  insert into events (actor, action, entity, entity_id, after) values ('system', 'seed', 'database', 'all', jsonb_build_object('tasks', jsonb_array_length(coalesce(p->'tasks', '[]'::jsonb)), 'by', 'nightly reset'));
  -- The scenario bank survives; its review state goes back to the seed approval (exactly as seed.sql does).
  update scenario_bank set status = 'approved', review_source = 'seed', reviewed_by = p->>'approver', reviewed_at = now() where ai_review is distinct from 'fail' and review_source is distinct from 'person';
  update scenario_bank set status = 'draft', review_source = null, reviewed_by = null, reviewed_at = null where ai_review = 'fail' and review_source is distinct from 'person';
  return jsonb_build_object('tasks', (select count(*) from tasks), 'employees', (select count(*) from employees), 'today', (select today::text from app_clock));
end $$;
revoke all on function demo_reset(jsonb) from public, anon, authenticated;
