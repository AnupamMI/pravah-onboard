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
| Read every row of the broadly readable tables directly, bypassing the app | The browser's publishable ("anon") key is public by nature, and the tables `employees`, `journey_templates`, `template_activities`, `tasks`, `feedback`, `nudges`, `agent_messages`, `events`, `documents`, `app_clock`, `pulses` and `meetings` have an RLS policy `for select to anon using (true)`. Anyone with the key can call the Supabase REST API and read them all, including other joiners' feedback and pulse answers. |
| See other people's data in the browser | `/api/state` filters the snapshot per viewer for **display** only; since the viewer is chosen by `?as=`, it is not access control. |
| Write to the database directly | **Not possible**: anon and authenticated have no write grants and no write policies; every write goes through server routes with the server-only key. |
| Read the sensitive tables | **Not possible**: answer keys (`quiz_cache`, `scenario_bank`, quiz questions), anonymous questions, AI audit and usage, exits, relocation and arrival data, pre-joining documents, policy versions and the peer circle are RLS-on with no grant and no policy. |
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
| `agent_messages`, `events` | — (scoped view via the server) | — (scoped view via the server) | — | all |
| `quiz_cache`, `scenario_bank`, `anon_questions`, `ai_usage`, `ai_cache`, `ai_calls`, `pod_members`, `exits`, `exit_surveys`, `relocations`, `arrival_checkins`, `policy_versions`, `prejoin_documents`, `circle_*` | — | — | — | — (server only) |

- **anon reads nothing.** The broad `*_read` policies are dropped and every grant to anon is revoked on every table.
- **Writes stay in server functions only.** No INSERT/UPDATE/DELETE policy exists; the server uses the server-only
  key (`SUPABASE_SERVICE_ROLE_KEY`, which bypasses RLS) after its own permission checks, as today.
- **Live updates** keep working: the browser's Supabase client now carries the session (`@supabase/ssr`), so Realtime
  only delivers changes to rows the person may read. Changes are only a "refetch now" signal; the data itself always
  comes from `/api/state`. The anonymous-questions channel stays a content-free broadcast.

## 3. Rollout steps

Do these in order on a staging project first. None of them has been done.

1. **Create OAuth clients** (free):
   - Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web). Authorised redirect URI:
     `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Microsoft Entra ID → App registrations → New registration. Redirect URI (Web): the same Supabase callback. Create
     a client secret. Use the tenant URL for a single company.
2. **Turn on the providers in Supabase**: Authentication → Sign In / Providers → Google and Azure (paste each client ID
   and secret there; they never go in this repo or in Vercel). Keep Email enabled for magic links. Authentication → URL
   Configuration: Site URL = the app's URL; add `https://<app>/auth/callback` (and `http://localhost:3000/auth/callback`
   for local testing) to the redirect allow-list.
3. **Map users to employees**: make sure each employee's `email` in `employees` is the address they sign in with.
   Linking happens automatically on first login (verified email). To pre-link or fix one, set
   `employees.auth_user_id` to the user's id from Authentication → Users.
4. **Apply the migration**: run `supabase/auth/020_auth_rls.sql` in the Supabase SQL Editor. It is deliberately
   **outside** `supabase/migrations/`, so `npm run db:migrate` never applies it by accident. From this moment the
   anon key reads nothing, so do step 5 straight after.
5. **Set `DEMO_MODE=false`** in the deployment's environment variables and redeploy. Turn off the nightly demo reset
   (remove the cron from `vercel.json` and `CRON_SECRET`) — it wipes data, which is right for a demo only.
6. **Check**: sign in as a joiner, a manager, a buddy and HR, and confirm each sees only their rows; confirm
   `/hr/ai` is refused for non-HR; confirm the REST API with the anon key returns permission denied.

**To roll back**: set `DEMO_MODE=true` and re-run the read policies from `supabase/schema.sql`
(the `*_read` block); `auth_user_id` can stay.

## 4. Out of scope

- **SAML SSO** (Okta, Entra SAML, Google Workspace SAML) needs a paid Supabase plan. It would be a configuration step in
  Supabase (Authentication → SSO) plus `signInWithSSO({ domain })` on the login page; **it is not built or claimed
  here.** OAuth with Google and Microsoft covers the same work accounts on the free plan.
- Real HRMS sync: role and team are read from the `employees` table; keeping it in step with an HRMS is a separate
  integration.
- Server-side permission checks per action already exist and are unchanged; this work changes *who* the server checks,
  not *what* each role may do.
- Rate limiting of the login endpoints is left to Supabase Auth's built-in limits.

## 5. Tests

All run offline: the database tests use PGlite (real Postgres in memory) with a stubbed `auth.uid()`; the Supabase
session is mocked. Nothing touches the live database.

- `src/lib/rls.test.ts` (37 tests): every role's reads, table by table (meetings included); joiners never see other joiners or the
  proposals about them addressed to their manager or HR; answer keys and auth ids are not readable; server-only tables
  stay closed even for HR; anon reads nothing; a signed-in user without an employee reads nothing; nobody writes directly.
- `src/lib/auth.test.ts` (17 tests): the `DEMO_MODE` switch; session → employee linking (verified email only, no
  takeover of a linked record); `?as=` and `actorId` ignored with real login (`/api/state`, a write route, a GET route);
  401 without a session; the proxy's redirects, 401s, public paths and HR gate; the login callback (code exchange,
  linking, safe `next`, no-employee sign-out, bad code) and sign-out; demo mode unchanged.
