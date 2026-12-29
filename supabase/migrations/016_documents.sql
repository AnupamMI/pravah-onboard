-- Document workflow (idempotent). Three server-only tables — no anon / authenticated access at all, so a browser can
-- never read them directly; the server routes apply the rules (letters: the joiner sees their own, HR all, a manager
-- none). Each write is ONE transaction with its events row (P0409 → HTTP 409 when the row changed since it was read).
--   issued_documents   relieving / experience letters as issued: frozen text, reference number, HMAC verification code
--   policy_versions    a policy re-published as v2, v3… (v1 is the document as seeded); joiners re-acknowledge
--   prejoin_documents  pre-joining documents: STATUS ONLY (submitted / HR checked the original) — no files, no numbers

create table if not exists issued_documents (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  type text not null check (type in ('relieving_letter', 'experience_letter')),
  ref_no text not null unique,
  verification_code text not null unique,
  title text not null,
  body text not null check (char_length(body) between 20 and 4000),
  issued_at timestamptz not null,
  issued_by text not null,
  issuer text not null,
  signer text not null,
  check (id = employee_id || '__' || type)
);

create table if not exists policy_versions (
  id text primary key,
  doc_id text not null references documents(id) on delete cascade,
  version int not null check (version >= 2),
  note text not null check (char_length(note) between 3 and 300),
  published_by text not null,
  published_on date not null,
  unique (doc_id, version),
  check (id = doc_id || '@v' || version)
);

create table if not exists prejoin_documents (
  id text primary key,
  employee_id text not null references employees(id) on delete cascade,
  kind text not null check (kind in ('id_proof', 'pan', 'address_proof', 'education', 'bank_details')),
  status text not null check (status in ('submitted', 'checked')),
  submitted_on date,
  checked_by text,
  checked_on date,
  check (id = employee_id || '__' || kind)
);

alter table issued_documents enable row level security;
alter table policy_versions enable row level security;
alter table prejoin_documents enable row level security;
revoke all on issued_documents, policy_versions, prejoin_documents from anon, authenticated;
grant all on issued_documents, policy_versions, prejoin_documents to service_role;

-- Re-acknowledgement tasks are a new task origin.
alter table tasks drop constraint if exists tasks_origin_check;
alter table tasks add constraint tasks_origin_check check (origin in ('template', 'agent_plan_change', 'exit', 'policy_ack'));

-- 9. Issue a letter: the letter row (unique per joiner + type, unique reference and code) + optionally the exit task
--    it completes (if still at its expected status) + the event. A second issue, or a reference number someone else
--    just took, is a conflict and nothing is written.
create or replace function issue_letter(p_doc jsonb, p_task_id text, p_task_expected text, p_task_patch jsonb, p_event jsonb)
returns void language plpgsql as $$
declare d issued_documents;
begin
  d := jsonb_populate_record(null::issued_documents, p_doc);
  insert into issued_documents values (d.*);
  if p_task_id is not null then
    perform _task_expect(p_task_id, p_task_expected);
    perform _task_patch(p_task_id, p_task_patch);
  end if;
  perform _events_append(jsonb_build_array(p_event));
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: this letter was just issued, or its reference number was just used';
end $$;

-- 10. Publish a policy version: the version row (unique per document + version) + re-acknowledgement task inserts +
--     superseded ack tasks closed (each still at its expected status) + events.
create or replace function publish_policy(p_version jsonb, p_task_updates jsonb, p_task_inserts jsonb, p_events jsonb)
returns void language plpgsql as $$
declare v policy_versions; u jsonb;
begin
  v := jsonb_populate_record(null::policy_versions, p_version);
  insert into policy_versions values (v.*);
  for u in select * from jsonb_array_elements(p_task_updates) loop
    perform _task_expect(u->>'id', u->>'expected_status');
    perform _task_patch(u->>'id', u->'patch');
  end loop;
  insert into tasks select * from jsonb_populate_recordset(null::tasks, p_task_inserts);
  perform _events_append(p_events);
exception
  when unique_violation then
    raise exception using errcode = 'P0409', message = 'conflict: this policy version was just published';
end $$;

-- 11. Pre-joining document status: only if it is still `p_expected` ('not_submitted' = no row). Back to
--     'not_submitted' deletes the row. Status only — the table has no column for a number or a file.
create or replace function prejoin_write(p_id text, p_expected text, p_row jsonb, p_event jsonb)
returns void language plpgsql as $$
declare cur text; r prejoin_documents;
begin
  perform pg_advisory_xact_lock(hashtext('prejoin:' || p_id));
  select status into cur from prejoin_documents where id = p_id for update;
  if cur is null then cur := 'not_submitted'; end if;
  if cur is distinct from p_expected then
    raise exception using errcode = 'P0409', message = format('conflict: %s is %s, expected %s', p_id, cur, p_expected);
  end if;
  if p_row is null then
    delete from prejoin_documents where id = p_id;
  else
    r := jsonb_populate_record(null::prejoin_documents, p_row);
    insert into prejoin_documents values (r.*)
    on conflict (id) do update set status = excluded.status, submitted_on = excluded.submitted_on, checked_by = excluded.checked_by, checked_on = excluded.checked_on;
  end if;
  perform _events_append(jsonb_build_array(p_event));
end $$;

revoke all on function issue_letter(jsonb, text, text, jsonb, jsonb), publish_policy(jsonb, jsonb, jsonb, jsonb), prejoin_write(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function issue_letter(jsonb, text, text, jsonb, jsonb), publish_policy(jsonb, jsonb, jsonb, jsonb), prejoin_write(text, text, jsonb, jsonb) to service_role;
