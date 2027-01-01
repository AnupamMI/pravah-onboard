# Security: real login and per-role database access

[← README](../README.md) · [Architecture](ARCHITECTURE.md) · [AI](AI.md) · [Testing](TESTING.md)

This document covers the work on branch `feat/auth-rls` (a draft pull request, **not merged and not deployed**). The
public demo on `main` keeps working as before: `DEMO_MODE` defaults to `true`, and the database migration in
`supabase/auth/020_auth_rls.sql` has **not** been applied to the live database.

## 1. Threat model: the public demo today

The demo has no login by design: all people and data are fictional, and anyone can try every role. That also means:

| What an attacker can do today | Why |
|---|---|
| Act as anyone, including HR, in every API call | The server takes the person from `?as=` (pages, GET routes) or `actorId` (request bodies). Permission checks are real, but they check the *claimed* person. |
| Read every row of the broadly readable tables directly, bypassing the app | The browser's publishable ("anon") key is public by nature, and the tables `employees`, `journey_templates`, `template_activities`, `tasks`, `feedback`, `nudges`, `agent_messages`, `events`, `documents`, `app_clock`, `pulses`, `meetings`, `app_settings` (the Autopilot switch), `ai_drafts` (pre-joining drafts), `past_cohort`, `learning_plans` and `reward_events` have an RLS policy `for select to anon using (true)`. Anyone with the key can call the Supabase REST API and read them all, including other joiners' feedback and pulse answers. |
| See other people's data in the browser | `/api/state` filters the snapshot per viewer for **display** only; since the viewer is chosen by `?as=`, it is not access control. |
| Write to the database directly | **Not possible**: anon and authenticated have no write grants and no write policies; every write goes through server routes with the server-only key. |
| Read the sensitive tables | **Not possible**: answer keys (`quiz_cache`, `scenario_bank`, quiz questions), anonymous questions, AI audit and usage, exits, relocation and arrival data, pre-joining documents, policy versions, the peer circle, HRMS events, briefs, the CEO cohort's questions and document summaries are RLS-on with no grant and no policy. |
| Use up the AI quota | Limited by per-person and global daily limits held in the database (see [AI.md](AI.md)). |

For a fictional demo this is acceptable and stated in the UI ("The person switcher is a demo — no login"). With real
employee data it is not. The design below closes the first three rows.

## 2. Design

**Identity comes only from a verified session.**

- Supabase Auth handles sign-in: **Google** and **Microsoft** (Azure) OAuth, plus an **email magic link** for local
  testing. The login page is `/login` (`src/components/LoginPanel.tsx`), in the app's style.
- The OAuth or magic-link redirect lands on `/auth/callback` (a server route). It exchanges the one-time code for a
  session, which `@supabase/ssr` keeps in HTTP-only cookies. `/auth/signout` ends the session.
- On every request the proxy (`src/proxy.ts`) verifies the session with Supabase Auth (`auth.getUser()`, not just a
  cookie decode) and refreshes its cookies. Without a session, pages redirect to `/login?next=…` and APIs answer 401.
  Public paths: `/`, `/login`, `/auth/*`, letter verification (`/verify`, `/api/verify`) and the cron job (which has
  its own secret).
- The server maps the verified user to an employee (`src/lib/server/auth/identity.ts`): first by
  `employees.auth_user_id`; on first login by the user's **verified** email matching the HRMS record (case-insensitive),
  which then links `auth_user_id`. An unverified or unknown email, or an employee already linked to another user, never
  matches. With no matching employee the callback signs the user out again with a plain message.
- **Role and team come only from the employees record.** Nothing the client sends can change them.

**`DEMO_MODE` (server env, default `true`).**

| | `DEMO_MODE=true` (default, the public demo) | `DEMO_MODE=false` (real login) |
|---|---|---|
| Who you are | `?as=` / `actorId` (the person switcher) | The verified session's employee; `?as=` and `actorId` are **ignored** |
| Server routes | as before | `handle()` overwrites `actorId` with the session's person; GET routes use `requestActor()`; `/api/state` scopes to the session's person |
| Header | Person switcher | Your name + **Sign out** |
| Pages without a session | open | redirect to `/login` |

**Database: per-role row-level security keyed to `auth.uid()`** (`supabase/auth/020_auth_rls.sql`).

- `employees.auth_user_id uuid unique` links Supabase Auth users to employees. It is never readable by browsers (column
  grant) and stripped from every snapshot.
- Three `security definer` helpers read `employees` without RLS, so policies don't recurse: `app_employee_id()`,
  `app_role()` and `app_can_see(emp)`, plus `app_is_contact(emp)` for a joiner's own manager and buddy.
- Who reads what (SELECT only; nobody writes directly):

| Table | Joiner | Manager | Buddy | HR |
|---|---|---|---|---|
| `tasks` | own | their joiners' + tasks they own | their buddy joiners' + tasks they own | all |
| `feedback` | about them | their joiners' | only the buddy notes they wrote | all |
| `pulses` | own | their joiners' | none ("Your manager and People Partner see it") | all |
| `quiz_attempts` (scores only; never questions or answers) | own | their joiners' | none | all |
| `issued_documents` (letters) | own | — | — | all |
| `nudges` (proposals) | addressed to them about themselves | their joiners' | — | all |
| `meetings` | those they attend | their joiners' + those they attend | those they attend + their buddy joiners' buddy lunches | all |
| `employees` | self, own manager and buddy, staff | + their joiners | + their buddy joiners | all |
| `documents`, `journey_templates`, `template_activities`, `app_clock` | all (signed in) | all | all | all |
| `app_settings` (Autopilot switch) | read (signed in) | read | read | read; **changed only through the server**, which checks the session's employee is HR |
| `agent_messages`, `events` | — (scoped view via the server) | — (scoped view via the server) | — | all |
| `ai_drafts` (pre-joining pack) | the welcome email once sent, the KRAs once approved | their joiners' (all) | — | all |
| `learning_plans` (never the check's questions or answers, nor the review) | own | their joiners' | — | all |
| `past_cohort` (scores), `reward_events` (outcome learning), `hrms_events` | — | — (mentor name and role via the server, never scores) | — | all |
| `cohort_questions` (anonymous: no person column, no event stored) | — | — | — | all |
| `ai_briefs` | own morning brief | own morning brief; skip-level talking points **only as the joiner's skip-level manager** (`app_skip_level_of`, mirrors `src/data/skipLevel.ts`) — never their own joiners' | own morning brief | own morning brief, every skip-level brief, the cohort's themes |
| `doc_summaries` | all (signed in) | all | all | all |
| `quiz_cache`, `scenario_bank`, `anon_questions`, `ai_usage`, `ai_cache`, `ai_calls`, `pod_members`, `exits`, `exit_surveys`, `relocations`, `arrival_checkins`, `policy_versions`, `prejoin_documents`, `circle_*` | — | — | — | — (server only) |

- **anon reads nothing.** The broad `*_read` policies are dropped and every grant to anon is revoked on every table.
- **The HRMS webhook** (`POST /api/integrations/hrms/new-hire`) is a machine-to-machine call: the proxy lets it through without a session, and the route accepts it only with the shared secret (`x-hrms-secret`, env `HRMS_WEBHOOK_SECRET`, constant-time compare; 503 until set, 401 if wrong). It never reads `actorId` or a session.
- **Writes stay in server functions only.** No INSERT/UPDATE/DELETE policy exists; the server uses the server-only
  key (`SUPABASE_SERVICE_ROLE_KEY`, which bypasses RLS) after its own permission checks, as today.
- **Live updates** keep working: the browser's Supabase client now carries the session (`@supabase/ssr`), so Realtime
  only delivers changes to rows the person may read. Changes are only a "refetch now" signal; the data itself always
  comes from `/api/state`. The anonymous-questions channel stays a content-free broadcast.

## 3. Rollout steps

One-time setup, on a staging project first. None of it has been done, and none of it changes the live app by itself.

1. **Create OAuth clients** (free):
   - Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web). Authorised redirect URI:
     `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Microsoft Entra ID → App registrations → New registration. Redirect URI (Web): the same Supabase callback. Create
     a client secret. Use the tenant URL for a single company.
2. **Turn on the providers in Supabase**: Authentication → Sign In / Providers → Google and Azure (paste each client ID
   and secret there; they never go in this repo or in Vercel). Keep Email enabled for magic links. Authentication → URL
   Configuration: Site URL = the app's URL; add `https://<app>/auth/callback` (and `http://localhost:3000/auth/callback`
   for local testing) to the redirect allow-list.

Then switch over in the order in [section 4](#4-switching-on-real-login-what-changes).

## 4. Switching on real login: what changes

### What breaks or changes when `DEMO_MODE=false`

| Area | Today (demo) | With real login |
|---|---|---|
| **Who you are** | The person switcher (`?as=`, `actorId`) | Only the verified session's employee. The switcher is gone from the header (your name + **Sign out** instead); `?as=` in a link and `actorId` in a request body are ignored, so an old deep link opens as *you*. |
| **Pages and APIs** | Open | Every page except `/`, `/login`, `/auth/*` and `/verify` redirects to `/login`; APIs answer 401 without a session. |
| **Live sync (Realtime)** | The browser subscribes with the anon key | The browser's Supabase client must carry the session (`@supabase/ssr` cookies). Once the migration is applied, Realtime delivers only changes to rows that person may read, and a signed-out browser gets nothing. Data still always comes from `/api/state`. |
| **`/demo` split screen** | Joiner, manager and HR side by side, each pane its own `?as=` | Needs a login, and all three panes become the signed-in person (`?as=` is ignored), so the three-role view stops making sense. Take it out of the navigation for a real deployment. |
| **Nightly reset (cron)** | `/api/cron/demo-reset` re-seeds the demo data every night | **Must be removed before real data exists**: it wipes the database. Delete the `crons` entry in `vercel.json` and the `CRON_SECRET` env var. Without `CRON_SECRET` the route refuses to run (503). |
| **Anon key** | Reads the 13 demo tables (`*_read` policies) | Reads nothing: the migration drops those policies and revokes every anon grant. The REST API answers "permission denied" without a session. |
| **Time slider** | Per-browser preview | Unchanged (preview only, writes off). |

**Linking existing employees to logins.** Nothing is imported. On first sign-in the server matches the session's
**verified** email to `employees.email` (case-insensitive) and stores the user's id in `employees.auth_user_id`; from
then on it matches by that id. An unverified or unknown email, or an employee already linked to another user, never
matches: the person is signed out with a plain message. Before switching, make sure every `employees.email` is the
address people sign in with. To fix one by hand, set `employees.auth_user_id` to the user's id from
Authentication → Users.

### Order of steps (no downtime)

The demo's read policies are granted to `anon, authenticated`, so signed-in browsers keep reading and receiving live
updates until the migration narrows them. That allows switching the app first and tightening the database second:

1. **Add the link column** (additive, harmless to the running demo):
   `alter table employees add column if not exists auth_user_id uuid unique;`
2. **Stop the nightly reset**: remove the cron from `vercel.json` and delete `CRON_SECRET`.
3. **Set `DEMO_MODE=false`** in the Vercel environment, then merge and deploy the branch. From here everyone signs in;
   reads still work under the old policies, so nothing goes dark.
4. **Sign in once as a joiner, a manager, a buddy and HR**: this links them, and checks each sees only their own data
   in the app and `/hr/ai` is refused for non-HR.
5. **Apply `supabase/auth/020_auth_rls.sql`** in the SQL Editor (it is outside `supabase/migrations/`, so
   `npm run db:migrate` never applies it by accident). Browsers already hold sessions, so live sync carries on, now
   scoped per role.
6. **Check the database**: the REST API with the anon key returns permission denied; signed in, each role reads only
   the rows in the table above.

Between steps 3 and 5 the database is still as open as today's demo (signed-in users can read every demo table
through the REST API). Keep that window short, and do step 1 to 6 in one sitting.

### Rollback

- **App only** (before step 5): set `DEMO_MODE=true` and redeploy. The person switcher is back; `auth_user_id` can stay.
- **After the migration** (step 5): also restore the demo reads in the SQL Editor. The migration revoked every anon
  grant, so recreate both the grant and the policy for each demo table:

  ```sql
  do $$
  declare t text;
  begin
    -- employees: every column except auth_user_id (never readable by browsers).
    grant select (id, name, department, designation, manager_id, buddy_id, joining_date, role, email, demo_added) on employees to anon;
    foreach t in array array['employees', 'journey_templates', 'template_activities', 'tasks', 'feedback', 'nudges',
                             'agent_messages', 'events', 'documents', 'app_clock', 'pulses', 'meetings', 'app_settings',
                             'ai_drafts', 'past_cohort', 'learning_plans', 'reward_events'] loop
      if t <> 'employees' then execute format('grant select on %I to anon', t); end if;
      execute format('drop policy if exists %I on %I', t || '_read', t);
      execute format('create policy %I on %I for select to anon, authenticated using (true)', t || '_read', t);
    end loop;
    -- learning_plans had a column grant to authenticated; the demo granted the whole table.
    grant select on learning_plans to authenticated;
    -- Migration 029's tables were never browser-readable in the demo: close them again.
    revoke all on hrms_events, ai_briefs, cohort_questions, doc_summaries from anon, authenticated;
  end $$;
  ```

  The per-role policies can stay: policies add up, so the broad `*_read` ones make the demo readable again.
- **Nightly reset**: put the cron back in `vercel.json` and set a new `CRON_SECRET`. Only for a demo, never with real
  data.

## 5. Out of scope

- **SAML SSO** (Okta, Entra SAML, Google Workspace SAML) needs a paid Supabase plan. It would be a configuration step in
  Supabase (Authentication → SSO) plus `signInWithSSO({ domain })` on the login page; **it is not built or claimed
  here.** OAuth with Google and Microsoft covers the same work accounts on the free plan.
- Two-way HRMS sync: the new-hire webhook creates joiners; role and team are then read from the `employees` table,
  and keeping them in step with the HRMS (changes, leavers) is a separate integration.
- Server-side permission checks per action already exist and are unchanged; this work changes *who* the server checks,
  not *what* each role may do.
- Rate limiting of the login endpoints is left to Supabase Auth's built-in limits.

## 6. Tests

All run offline: the database tests use PGlite (real Postgres in memory) with a stubbed `auth.uid()`; the Supabase
session is mocked. Nothing touches the live database.

- `src/lib/rls.test.ts` (71 tests): every table in the schema has RLS on, anon holds no privilege on any of them and no signed-in role can write directly (read from the catalog, so a new table without RLS fails the test); every role's reads, table by table (meetings included); joiners never see other joiners or the
  proposals about them addressed to their manager or HR; answer keys and auth ids are not readable; server-only tables
  stay closed even for HR; anon reads nothing; a signed-in user without an employee reads nothing; nobody writes directly; buddies read only
  the buddy notes they wrote and no pulses or knowledge-check attempts; the rollback SQL in section 4 restores the demo's
  reads (without the `auth_user_id` column). The tables from migrations 025–029: pre-joining drafts (a joiner only the
  sent welcome email and approved KRAs; managers their joiners'; no buddy), learning plans (never the check's answers),
  past-cohort scores, outcome-learning rewards and HRMS events HR-only, the CEO cohort's questions anonymous (no person
  column) and HR-only, skip-level talking points only for the skip-level manager and HR (not the joiner, not the
  direct manager; the SQL helper matches `src/data/skipLevel.ts` for every employee), morning briefs their own person,
  document summaries every signed-in person; anon reads none of them and nobody writes any of them directly. Migration
  030's columns follow their tables: the reason a person gave for saying no (`nudges.reject_reason`) is readable exactly
  where the proposal is (the joiner hers, a manager their joiners', HR all, no buddy), the probability log
  (`reward_events.options` / `propensity` / `window_end`) HR-only like the rewards; nobody writes either directly, not
  even HR (`decide_nudge` and `_nudge_patch` are service-role only).
- `src/lib/auth.test.ts` (33 tests): the `DEMO_MODE` switch; session → employee linking (verified email only, no
  takeover of a linked record); `?as=` and `actorId` ignored with real login (`/api/state`, a write route, a GET route);
  401 without a session; the proxy's redirects, 401s, public paths and HR gate; the login callback (code exchange,
  linking, safe `next`, no-employee sign-out, bad code) and sign-out; demo mode unchanged. The routes from 025–029 (briefs, business overview, cohort, Integrations, learning, outcome learning, pre-joining pack,
  recommendations, AI work summary): 401 without a session even claiming HR; a joiner claiming HR can't simulate a hire,
  group the CEO's questions or open HR summaries; skip-level talking points by the session's person; a session's
  anonymous question stores no person or event; the HRMS webhook passes the proxy without a session and needs the
  secret only (503 unset, 401 wrong — even with an HR session — 200 with it and no session). The Day-30 survey's "Update my answers" goes through `/api/feedback`, which takes the joiner from the session: 401 without one, 403 for a manager or HR session claiming to be her, and her own session adds the new answer as hers (whatever `actorId` says) while earlier answers stay.