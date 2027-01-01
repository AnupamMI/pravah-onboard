# Architecture & features

[← README](../README.md) · [Architecture & features](ARCHITECTURE.md) · [AI](AI.md) · [Testing](TESTING.md)

How Pravah Onboard is built, every feature in detail, setup and deployment, the live-change playbook and the brief checklist.

## At a glance

| | |
|---|---|
| **Try it in 2 minutes** | Open [/demo](https://pravah-onboard.vercel.app/demo) → in a joiner's pane (Aarav or Kabir on the shared demo) complete "POSH & PII Training" (read the two documents, pass the short check, acknowledge) → the Manager and HR panes update within a second. Then open **Ask Pravah** (bottom right): "What should I complete this week?" |
| **Demo people** | Joiner **Sneha Iyer** (Day 31, falling behind) · Manager **Ananya Sharma** (HR Manager) · HR **Meera Joshi** (People Partner). Other joiners: Aarav, Priya, Rohan, Kabir. Demo date: 23 Dec 2026 (HR › Time slider previews other dates in your browser) |
| **Progress at the demo date** | Aarav 75 · Priya 45 · Rohan 90 · Sneha 35 · Kabir 60 (as in the brief; `npm run check:progress` verifies it) |
| **Architecture** | Next.js 16 App Router + React 19 + Tailwind v4 · Postgres on Supabase (RLS: browser read-only) + Realtime · every write through a zod-validated server route · pure, unit-tested rules in `src/lib/` · [details](#architecture) |
| **AI layer** | Groq (gpt-oss-120b / 20b, qwen backup) → optional Gemini → deterministic rules. The LLM only explains, summarises, answers and drafts; it never decides a number. Every call is audited (HR › AI Control Room, optional Langfuse) · [details](AI.md#rules-vs-llm) |
| **Guardrails** | Every score shows its signals ("Why?"). Agents only propose; messages, escalations and plan changes need a human approval click (HR's optional Autopilot approves only low-risk reminders to joiners, buddy check-ins and welcome emails, and is off by default). Document answers are grounded or "I don't know — ask {owner}". No key or a failed call → the same feature with an "AI offline" badge |
| **Simulated** | Sending: approved reminders, escalations and letters are marked **"Demo — not really sent"**. Also the date, the HRMS check-in times and the documents' content · [full table](#built-vs-simulated) · [known limitations](../README.md#known-limitations--next-steps) |
| **Tests** | 1137 Vitest tests (`npm test`, details in [TESTING.md](TESTING.md)): rules, health, permissions, agents, assistant grounding, atomic writes / 409s, AI audit, plain-language copy limits. Lint and typecheck run with zero warnings |

## Problem and users

New joiners get lost in week one ("nobody told me when POSH was"), managers forget the four things only they can do (KRAs, buddy coordination, role shadowing, feedback), and HR usually finds out at Day 90. The plan lives in a spreadsheet nobody opens.

| User | Needs | Gets |
|---|---|---|
| **New joiner** | What do I do this week, who do I ask, am I on track? | Personal 90-day journey, this week's tasks, progress and outcomes, surveys, documents, an assistant that answers from policy documents |
| **Hiring manager** | Who needs me, what do I owe them? | Joiner cards with health and "Why?", my responsibilities, pending/overdue work, feedback, approval queue |
| **HR / People Partner** | Where are the bottlenecks, who is at risk, what should we do? | Org overview, employee × phase matrix, risks, department trends, Analyst agent summary, agent board, approvals, new joiners, templates |

## Architecture

```mermaid
flowchart LR
  subgraph BROWSER["Browser: 3 dashboards and /demo"]
    UI["React client components"]
  end
  subgraph SERVER["Next.js route handlers, server only"]
    API["zod-validated API routes"]
    ACT["Actions, approvals, joiners"]
    AG["Coordinator and agents"]
    AS["Assistant loop and tools"]
    RULES["Rules: progress, health, overdue, agentRules, timeline"]
    LLM["LLM provider wrapper: groq, gemini, none"]
  end
  DB[("Postgres on Supabase, RLS: anon read-only")]
  RT[("Supabase Realtime")]
  UI -->|"POST /api/..."| API
  API --> ACT
  API --> AG
  API --> AS
  ACT --> RULES
  AG --> RULES
  AS --> RULES
  AG -->|"drafts and summaries only"| LLM
  AS -->|"answers only"| LLM
  ACT -->|"writes with secret key"| DB
  AG -->|"proposals"| DB
  DB --> RT
  RT -->|"change, then refetch /api/state"| UI
  UI -.->|"anon SELECT"| DB
```

- **One source of truth:** Postgres on Supabase. The browser can only `SELECT` (RLS); every write goes through a server route that checks permissions, writes with the secret key and appends an `events` row.
- **Atomic writes + optimistic concurrency:** a task status change, a feedback row, an approval decision (nudge + plan-change tasks), a knowledge-check submission (attempt + task + event) and an agent run's results (proposal closes / refreshes / inserts + its board messages + event) are each written in one Postgres transaction (`update_task_status`, `add_feedback_atomic`, `decide_nudge`, `submit_quiz_attempt`, `agent_write_run`; service role only, `migrations/010`–`011`). An agent run that finds a proposal decided meanwhile writes nothing and re-plans from fresh data; a human-edited draft is never overwritten. Each first checks the row still has the status that was read, else it writes nothing and the route returns 409 ("This task was just updated by someone else — refreshed"), and the browser refetches. The in-memory store does the same checks and writes in one synchronous step.
- **Snapshot pattern:** the client fetches `/api/state` (one consistent snapshot, already filtered to the simulated date, and filtered to the chosen person's role for display — not access control until real login exists, [draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1)) and refetches 120 ms (a debounce in code) after any Realtime change. Without Supabase env vars an in-memory store is used and browsers poll every 2 s.
- **Rules in `src/lib/`, pure and unit-tested:** the UI, the agents and the assistant all call the same functions.
- **AI audit in one place:** every LLM call, cache hit, rejected reply and fallback is recorded by the provider wrapper into `ai_calls` after the response (optional Langfuse traces); HR sees it at `/hr/ai`. See "AI audit & observability".

## Data model

| Table | What it holds |
|---|---|
| `employees` | People: role joiner / manager / buddy / hr, department, manager, buddy, joining date, `demo_added` |
| `journey_templates` | Templates with `match_rules` (department, designation, designation contains, `any` of several) |
| `template_activities` | Activities per template: phase, owner role, start/end day offset, mandatory, tags, resources, `verify` (none / quiz / quiz_ack / confirm / hr_verify) |
| `tasks` | A joiner's dated, owned copy of each activity: status (not started / in progress / awaiting verification / completed), `completed_at`, `verify`, `verified_by`, `verified_at`, `opened_docs`, `opened_at`, `time_spent_s`, `read_progress` (reading gate), `talk_prompts` / `talk_source` / `discussed_by` / `discussed_at` (1:1 prompts), `origin` (template / agent_plan_change), `adapted_note`, `adapted_on`, `adapted_prev` |
| `feedback` | Manager notes, buddy notes, surveys and check-ins (Week 1, Day 30, Day 60, Day 90), the joiner's pre-joining `expectations` and the manager's `success_measures`. `answers` (jsonb) holds structured answers: the three expectation questions, Day-30 "how close is the role" (1–5), Week-1 Yes / Partly / Not yet, Day-60 ratings and blockers |
| `nudges` | Agent proposals: kind (reminder / escalation / plan_change / reschedule), signals, draft, proposed changes, status (proposed → sent / approved / dismissed), who decided |
| `agent_messages` | What agents said to each other, per run (the agent board) |
| `events` | Append-only log of every write |
| `documents` | Policies, joining docs, learning paths (assistant search, knowledge checks): `version`, `approved` |
| `quiz_attempts` | Knowledge-check attempts: questions with correct answers, answers, score, pass, duration, reflection, integrity `signals`. **No anon access** (RLS, no policy), so the browser never sees answers |
| `quiz_cache` | LLM-written question pools and 1:1 prompts, one row per document version (kept across `db:reset`) |
| `anon_questions` | Anonymous questions: text, day asked, department (only if 3+ joiners share it), status (pending / ai_answered / answered / hidden / held), HR's public reply, and the triage result: `triage`, `triage_reason`, `triage_source` (rules / ai), `answered_from`, `draft_reply`, `me_too`, `topic`, `board_queue` (plain-English lines for the next agent run). **No user id, email, session, tab or IP column.** No anon access (RLS); answered ones reach browsers as the FAQ through `/api/state` |
| `pulses` | Weekly pulse: joiner, week (Monday), score 1–5, optional "What blocked you?" text, `help` ("did you have someone you could ask for help?" Yes / Not really). One per joiner per week |
| `pod_members` | Onboarding pods: joiner → pod, `opted_out`, who assigned it. **No anon access** (RLS, no policy): opting out is private, so `/api/state` carries active memberships only, without the flag |
| `ai_usage` | Per real (UTC) day and feature: calls, cache hits, tokens in / out, fallbacks; also per-person assistant counters (`user:` keys, never shown). Kept across `db:reset`. Server only |
| `ai_cache` | Cached LLM results (document answers 24 h, Helpdesk agent decisions, review summaries, document fixes) keyed by a hash of the normalised input + role + document versions. Kept across `db:reset`. Server only |
| `ai_calls` | AI audit: one row per LLM call, cache hit, validation reject or fallback — feature, model, prompt version, latency, tokens, outcome, reasons, `run_id`, `actor_role` (a role, **no person id column**), masked input/output previews (≤ 300 chars). Kept across `db:reset`. Server only. See "AI audit & observability" |
| `app_clock` | The simulated "today" |
| `meetings` | A joiner's first-90-day meetings: `kind` (hr_session / manager_1on1 / buddy_lunch / buddy_coffee / team_intro / check_in_30 / 60 / 90 / cohort — the Week-4 CEO session, migration `025`), `attendee_ids`, `date` + `start_time` / `end_time` (IST), fictional `location` / `link`, `status` (scheduled / postponed / cancelled / done), optional `task_id`. `request` is a pending postpone; `prev_slot`, `reschedule_reason` and `rescheduled_on` record an approved move; `created_on` and `done_on` are used by the time slider. Anon can read it (RLS select); writes go through the service role only (`meeting_write`, `decide_reschedule`, migrations `021`–`022`) |
| `past_cohort` | Fictional earlier cohort (demo data): 60 past joiners' onboarding behaviour and outcomes, `mentor_opt_in`, `years_in_role`; no personal attributes. Static: the nightly reset keeps it (migration `027`) |
| `hrms_events` | Each HRMS new-hire event: platform, the standard payload, the steps taken, the joiner created, simulated or not (migration `029`; emptied by the reset) |
| `ai_briefs` | Morning briefs (per person per day), skip-level talking points (per joiner) and the CEO cohort's themes: content, AI or rules, why (migration `029`; server-only; emptied by the reset) |
| `cohort_questions` | Anonymous Week-4 CEO-session questions: text, session, day — no person (migration `029`; server-only; reseeded by the reset) |
| `doc_summaries` | 2-minute summaries of a document version with the second model's verdict (migration `029`; an AI cache kept by the reset) |
| `reward_events` | Outcome learning: `kind` choice (the strategy chosen, reward 0, why) or reward (+1 / −1 and the rule), `decision`, `arm`, `nudge_id`, `joiner_id`, `on_date` (migration `028`; emptied by the reset, refilled by its agent run) |
| `learning_plans` | Saved AI learning plans: topics, the check (answers server-side), practice steps with sources, `generated_by`, `model`, the second model's `review` (migration `027`; emptied by the reset) |
| `ai_drafts` | The pre-joining pack: one draft per kind per joiner (welcome_email / manager_brief / success_measures / kra / calls / it_readiness), `content`, `status` (draft / edited / approved / sent — sent is simulated), `generated_by` (llm / rules) and `model`, `seeded`, `data` (call slots), `approved_by` (a person, or `agent:autopilot` for a welcome email), KRA `confirmed_by`. Anon can read it (RLS select); writes go through the service role only (migration `026`) |

## Live sync and time travel

- **Live sync:** a change made in one pane shows in the others within a second or two (observed on live, Dec 2026). Changes made by someone else appear as a toast in the bottom-left (at most 2, gone after 3 s).
- **Time slider** (HR › Tools): a **per-browser preview**. It sets a cookie in this browser only; every snapshot this browser asks for is computed on the server for the previewed date (`loadSnapshot` → `src/lib/timeline.ts`), and the shared clock (`app_clock`) never moves, so other people using the demo keep seeing the demo date. While previewing, write actions are off — the browser shows "Preview mode — go back to today to make changes" and the server refuses writes with 409 (`src/lib/server/preview.ts`). Reads, Ask Pravah and "Back to today" still work. `TIME_SLIDER_MODE=shared` (server env, for a local run) restores the old shared clock, e.g. for live-change playbook (b).
- **Time-travel consistency** (`src/lib/timeline.ts`): every write is stamped with the simulated date. When the date moves back, everything stamped later is treated as not having happened yet:
  - feedback and surveys, task completions
  - plan changes: added tasks disappear and moved tasks return to their old dates
  - agent proposals and runs, and activity events

  Sneha's Day-30 survey doesn't exist at Day 8, so no plan change can be based on it (tested).

## Reviews, pulse, readiness and content gaps

- **90-day review pack** (`src/lib/review.ts`, `/review/[id]`). For a joiner within 7 days of Day 90 (Rohan at the demo date), HR and that joiner's manager see "Prepare 90-day review". One page compiled from the data: completion by phase, verified vs self-reported, knowledge-check scores, feedback and surveys with quotes, pulse trend, health history (every 14 days, through `asOf`), open items. The summary (strengths, watch-outs with evidence, 3 talking points) is one LLM call, cached by a fingerprint of the pack, labelled **"AI summary · check before use"**; the rules summary is the fallback. "Download as PDF" uses the browser's print dialog with a print stylesheet.
- **Weekly pulse** (`src/lib/pulse.ts`). A one-tap "How was your week?" card with 5 faces and an optional "What blocked you?". It isn't anonymous (the card says so). Health signal: a score ≤ 2 two weeks running in the last 14 days → at most Watch. Small trend on the manager's joiner cards and in HR's risk panel. Blocker text goes to the Analyst agent fenced as data. Seed: Sneha 4 → 3 → 2 → 2, Rohan steady 5s.
- **Day-1 readiness** (`src/components/Readiness.tsx`, `src/lib/ics.ts`). Before Day 0 a joiner sees a countdown, what to bring, the (fictional) office address with a map link, who meets them at reception, the Day-1 schedule, manager and buddy cards and the pre-joining checklist. "Add to calendar" builds an `.ics` file in the browser (Day 1, buddy lunch, KRA conversation; CRLF, folded lines, UTC times).
- **Content gaps** (`src/lib/docQuality.ts`). Most-missed knowledge-check questions per document with % missed and the source section ("Documents that may be unclear", at least 3 answers and 40% missed), a suggested fix (one small-model line, cached; rules fallback), next to recurring anonymous questions.

## Expectations, belonging, paced learning and pods

- **Expectation check** (`src/lib/expectations.ts`). Before Day 0 the joiner answers three questions (what they expect to work on, what success looks like, what they're most unsure about); the Day-30 survey asks them again plus "How close is the role to what you expected?" (1–5). **The rules decide the status** — the share of the manager's success-measure terms the expectations mention (40%+ aligned, 20%+ partly, else gap), and a Day-30 answer of 2/5 or less is always a gap. One small-model call (cached by the inputs) words the summary and picks the differences to quote; every quote is checked against the answers, or the rules version is shown. A gap is a health signal (−10) and the Journey agent proposes "Clarify role expectations with {name} in your next 1:1 — {name} expected “…”, success measures say “…”" to the manager (approval as usual). Seed: Rohan and Aarav aligned, Priya partly aligned, Sneha gap.
- **Belonging + survey cadence** (`src/lib/checkins.ts`, `src/lib/pulse.ts`). The weekly pulse adds "This week, did you have someone you could ask for help?"; two "Not really" in a row is a belonging signal (−6) and an Analyst theme. A Week-1 check-in (Days 5–10: setup ready, know who to ask, clarity on first tasks) and a Day-60 survey (Days 60–65: team integration, confidence in role, unresolved blockers) use the same open / locked / done cards as Day 30 / Day 90. They aren't plan tasks, so progress doesn't change. HR "Feedback & survey insights" shows all four checkpoints (responses, average, lowest answer quoted) and the expectation check per joiner.
- **Paced content + 2-minute summaries** (`src/lib/paced.ts`, `src/lib/summary.ts`). "Today's 15 minutes" releases learning by journey day (the start date of the activity that links it), most urgent first, up to ~15 minutes; the full library stays open. Each document opens with a 2-minute summary — key points and "what this means for you in your role" — written by the LLM from the document only: every key point carries a quote that must appear word for word in the document, or it's dropped (too few left → the first paragraphs). Cached per document version and pre-generated by `npm run quiz:warm`. The reading gate still applies to the full text below it (its timer starts at the full document).
- **Attention insights** (`src/lib/attentionInsight.ts`, `src/lib/server/attentionInsights.ts`). Each "Who needs attention" card opens with one sentence linking what the joiner has finished to the biggest signal and the first action. Rules still pick who is listed, the reason and the actions; one batched `LLM_MODEL_SMALL` call per manager only phrases the sentence, from those same facts. It is used only if it names the joiner, uses no number that isn't in the facts, and makes no gendered or ownership slip; otherwise the rules sentence is shown. Labelled "AI insight" or "Rules", cached per joiner under a hash of the facts (reused until the signals change) and pre-generated by `npm run quiz:warm`.
- **Onboarding pods** (`src/lib/pods.ts`). Pods of 2–3 joiners grouped by joining week (within 6 days), preferring different departments; new joiners are placed automatically, HR can move people, and a joiner can opt out privately. "Your pod" shows names, roles, teams and contact details only. When every member finishes a phase, all members see "Your pod completed {phase} together" (logged once as a `pod.milestone` event); after Days 1–30 the Follow-up agent proposes a pod lunch to HR (SIMULATED, approval needed). The Week-4 Cohort task shows the pod attending together. Seed: Sneha + Aarav, Priya + Kabir, Rohan on his own ("no other joiners started the same week").

## Exit flow — joiners who leave during onboarding

`src/lib/exits.ts` (rules), `src/lib/server/exits.ts`, `src/components/ExitFlow.tsx`, migration `013_exits.sql`.

- **Not joining (pre-joining dropout).** HR or the joiner's manager records it with a reason category (offer elsewhere, personal, relocation, compensation, other) and an optional note. The note goes to HR and the manager only; the snapshot strips it. Open pre-joining tasks close as "Not needed — not joining". The Follow-up agent then proposes the follow-ups: cancel the laptop and access requests, tell the buddy and the manager (all SIMULATED), and release the pod seat. A person approves each one.
- **Leaving (Days 1–90).** Same form, plus the last working day. Open onboarding tasks close as "Not needed — leaving"; completed work stays as read-only history. Six exit tasks are added, dated back from the last day:
  - handover note (manager)
  - return laptop & ID (joiner)
  - remove access (IT, demo)
  - relieving & experience letter (HR)
  - final settlement (Finance, demo)
  - optional anonymous exit survey (joiner)

  After the last day the status is "Left", the profile is read-only and access ends (demo). "Left" is derived from the date, so time travel works.
- **Undo.** "Resignation withdrawn" (or "Joining after all") restores the plan exactly: each closed task keeps its previous status in `exit_prev`, and the exit tasks are deleted. The round trip is tested in memory and on Postgres.
- **Atomic.** Raising and withdrawing are each one Postgres call (`exit_write`): the exit row, every task close or restore, the exit-task inserts or deletes, and the event. A stale read returns 409. Approving the pod-seat release removes the membership inside the same `decide_nudge` transaction.
- **Numbers.** Closed and exit tasks never count towards progress, expected progress or overdue. Leavers are left out of every average, with a note saying so, and counts read "5 active · 1 left". Leavers get no health score, reminders or plan changes, and never an attrition-risk score.
- **Pods.** A pod's shared milestone ignores members who are leaving or not joining, so a leaver never blocks the rest of the pod (tested).
- **Early exits (first 90 days)** on `/hr`: total, before Day 1 vs during onboarding, by department and by reason. Reasons, both per department and overall, show only for groups of at least 3 exits; otherwise "Not enough to show".
- **Anonymous exit survey.** Five questions (expectations vs reality, manager support, onboarding clarity, belonging, what would have helped) plus free text. The `exit_surveys` table has no person-id or department column at all. The leaver's onboarding signals (missed check-ins, expectation gap, low-pulse weeks, overdue at exit) are computed by rules when the survey is submitted and stored as counts and flags only. The survey never reaches the snapshot.
- **Exit learning loop (Analyst).** Each full run groups the exit surveys into themes (rules) and compares them with the stored signals. It then proposes "What we can fix for future joiners" suggestions to HR in the approval queue (filter `?type=future`). The AI only words them. They are about the process: no one is named or blamed, nothing is predicted. Approving adds the fix to HR's action list. The Analyst's board line in the Control Room reports the exit surveys and suggestions.
- **Demo.** The five brief joiners are never exited by the seed or by reset. On `/hr`, "Leaving or not joining" has "Add a demo joiner who started 20 days ago" (removable like any demo joiner) to try "Leaving"; add a future joiner with the form to try "Not joining".

## Documents — exit letters, policy acknowledgements, pre-joining checklist

`src/lib/letters.ts`, `src/lib/server/letters.ts`, `src/lib/pdf.ts`, `src/lib/policyAcks.ts`, `src/lib/prejoin.ts`, migration `016_documents.sql`. The template, fill and PDF parts are adapted from the builder's earlier Pravah HR workflow project (copied, not shared code).

- **Exit letters (relieving + experience).** On `/hr` → "Exit letters": HR presses **Generate**. The preview fills the template's `{{placeholders}}`; an unknown one is highlighted and blocks issuing. HR can edit the text, then **Approve & issue** (a human click). One atomic write stores the letter and its event; a second issue is a 409. The text is frozen at issue; the event carries only the type and reference, never the text. The relieving letter is allowed only after the last working day. When both letters exist, the exit task "Relieving & experience letter" completes. The issuer is the fictional "Pravah Demo Company", and the PDF carries a SAMPLE watermark. The PDF is made in the browser (pdf-lib); nothing is uploaded. "Email to joiner" is SIMULATED: nothing is sent.
- **Who sees letters.** The `issued_documents` table is server-only (RLS, no anon access) and never in the snapshot. The joiner sees and downloads their own letters, HR sees all, and a manager or buddy gets a 403 (tested).
- **Reference + verification code.** Reference `PDC/HR/<year>/<nnnn>`. The code is an HMAC-SHA256 of (reference, employee, issued at) with `LETTER_SIGNING_SECRET`, which lives only in env, so a code can't be forged. Editing a stored row (another person, another reference) also invalidates it (tested). **`/verify`** (public, 20 tries a minute per IP) shows only "valid · letter type · issued date · company (sample) · name masked (T\*\*\* J\*\*\*)". No salary or other data.
- **Policy acknowledgements.** Every policy starts at v1, acknowledged through its knowledge check. HR → "Missing acknowledgements" → **Publish new version** with a one-line "what changed". In one write, every active joiner who acknowledged an older version gets "Acknowledge <policy> vN" (due in 7 days), and older open ack tasks close as superseded. Only the joiner can press **I acknowledge vN**, which records the version and the time. The panel shows, per policy version, who hasn't acknowledged. After 3 days the Follow-up agent drafts a reminder, which waits for approval like every proposal.
- **Pre-joining documents (status only).** ID proof, PAN, address proof, education, bank details: not submitted / submitted / HR checked original. The joiner marks a document submitted; HR ticks "Checked original" after seeing it in person. "Documents are checked in person; Pravah stores status only." No files and no numbers: the table has no such column, and the API refuses extra fields (tested).

## Joiner Circle — new joiners helping each other

`src/lib/circle.ts` (rules), `src/lib/server/circle.ts`, `src/components/Circle.tsx`, migration `017_circle.sql`. On the joiner page; HR moderates under "Joiner Circle" on `/hr`.

- **Opt-in profile, off by default.** Neighbourhood (an area from the relocation guide, or typed — area level only), commute mode, hometown, up to 5 interests. All optional; edit or hide any time. Address-like text (flat/house numbers, PIN codes, "12 MG Road", tower + flat, floors), phone numbers and email addresses are refused before anything is stored. There is no column for an address or a location, and no location tracking.
- **Commute buddies.** Suggested only when **both** people opted in, and only for the same area or the same metro line (e.g. MG Road and Sushant Lok 1 → "Same route: Yellow Line metro"). Hiding your profile removes you from everyone's suggestions at once. "Say hi" sends an in-app intro; the other person accepts or ignores. Ignoring is quiet: the sender isn't told.
- **Flat / PG board.** Posts such as "Looking for a flatmate near MG Road from 1 Jan" disappear after 14 days (time travel included).
- **Cohort threads.** Posts and replies per joining quarter (e.g. "Oct–Dec 2026 joiners"), async with no real-time chat. "Open cohort channel" opens an in-app "Where does your company chat?" panel (Slack, Microsoft Teams, Google Chat — generic icons, no brand logos); picking one only shows a "Demo — not connected" note, nothing leaves the app. HR has a matching "Team chat" demo setting in Joiner Circle moderation, saved in that browser only.
- **Safety.** Every post is screened by the Helpdesk with the same rules as anonymous questions. Harassment, POSH or safety posts are hidden and routed to the Internal Committee, and the poster sees the confidential routes. Spam or abuse is held. Every post and reply has a Report button: one report hides the post until HR looks. HR can hide or restore, except IC-routed posts, which stay with the IC. Per-person daily limits: 5 posts (a safety post always goes through), 5 intros, 10 reports.
- **Who sees what.** The four tables are server-only (RLS, no anon access) and never in the snapshot. Active joiners see the board and their own cohort; HR sees everything for moderation; managers and buddies get a 403. Someone who has left is out.
- **AI loop.** Questions asked in cohort threads are grouped like anonymous questions and counted by distinct joiners. They appear in **Content gaps** as "3 joiners asked about “Cab policy for late shifts?” in cohort threads", with a possible document gap. Counted, never named.
- **Control Room.** The Helpdesk card shows Circle posts screened and flagged (the snapshot carries only a date and a flag per post). Its board lines say what happened by role only ("a Circle post was hidden after a report"), with no person ids or names. Events record the kind and status, never the post text, area or hometown.
- **Demo data.** None is seeded: the Circle starts empty and everyone starts hidden.

## Meetings calendar

`src/lib/meetings.ts` (seed, conflicts, slots, scoping, .ics), `src/lib/agents/meetings.ts` (Follow-up agent rules), `src/lib/server/meetings.ts`, `src/app/api/meetings/route.ts`, `src/components/Meetings.tsx`, migrations `021_meetings.sql`, `022_meeting_slot_check.sql` and `023_buddy_coffee.sql`.

- **Seed.** Each joiner gets 13 meetings: HR orientation and buddy lunch on Day 0, team intro, a KRA 1:1, fortnightly 1:1s, and Day-30/60/90 check-ins. Each buddy–joiner pair also gets one upcoming 30-minute buddy coffee in the next two weeks, one pair per working day (skipping 25 Dec and 1 Jan), at a time neither has another meeting (kind `buddy_coffee`, migration `023`). They fall on weekdays, and meetings already past are done. Four are linked to their plan task (orientation, buddy lunch, KRA, Day-90). Tasks are not touched, so progress stays 75 / 45 / 90 / 35 / 60. The seed also sets up the story: Sneha's Day-30 check-in was missed, her KRA talk was cancelled, and Ananya is double-booked on Tue 29 Dec. `db:reset`, the nightly `demo_reset()` and "Add new joiner" all create meetings from the same function.
- **Views.** Everyone sees the meetings they attend. On top of that, a manager sees all their joiners' meetings; a buddy sees their buddy joiners' buddy lunches but never the manager's 1:1s or HR check-ins they aren't in; HR sees every meeting, with department and joiner filters and double-bookings named in text. Each view has a Mon–Fri week view, an upcoming list and a missed list, and every meeting has an "Add to calendar" button (an RFC 5545 .ics file built in the browser, times in UTC from IST). `/api/state` sends each person only the meetings they may see (`visibleMeetings`); this filter is for display, not access control, until real login exists (draft PR #1). While a change is pending, the joiner sees only "Time change requested — waiting for approval": `/api/state` strips who asked, why and the time asked for, and the manager and HR keep the full details. The time slider shows meetings as they were on the chosen day and blocks writes.
- **Postpone → approval.** HR, the joiner's manager, or the buddy (only for a meeting the buddy attends, e.g. the buddy lunch) picks a new time and gives a short reason. Rules check the slot: a weekday, from today on, 09:30–18:30, and no attendee double-booked. Other pending requests' new times count as taken, so two requests can't aim at the same person's same slot. The error names who and which meeting, and the server suggests the next free time. The postpone is only a *request* on the meeting. The existing **Follow-up agent** then turns it into one grouped proposal, e.g. "Reschedule: Sneha's Day-30 check-in → Thu 24 Dec, 3 notices". It contains the meeting move and, if the linked plan task is open and due before the new date, that task's new due date. **Nobody approves their own request:** the joiner's manager approves, unless the manager asked (then HR); if HR asked, the manager (or another HR person). The requester's queue and calendar show "Needs approval from HR" (or the manager's name), and the server refuses their approval (403). The LLM writes only the notice body, in the agent run's single draft call (audited as `agent_draft` in `ai_calls` and Langfuse). Who, when and where come from rules and are added under the body, and the template text is used when AI is offline. A missed meeting (its day passed and nobody marked it done) gets the same proposal for the next free time, with pending requests counted as taken.
- **Approve** first re-checks the new time with the same rules (another reschedule may have taken it, or a missed meeting's proposed day may have passed). If it isn't free, the answer is 409 "That time is no longer free — next free: …" and nothing is written. Otherwise it moves the meeting (status "Moved", old time kept), moves the task if needed, closes the proposal and logs one `meeting.notice_sent_simulated` event per attendee. All of this is one transaction (`decide_reschedule`), which checks the clash again inside the transaction under a lock (migration 022), so two approvals into the same slot can't both succeed. A stale meeting returns 409 with nothing written. The notices appear in the "Team chat (demo)" feed and in activity, labelled "Demo — not really sent". A joiner sees only the notice addressed to them. Undo is the usual 10-second window, during which nothing is written. Dismiss keeps the time and clears the request.
- **Ask Pravah** has a `get_meetings` tool for every role, scoped like `/api/state` ("When is my 30-day check-in?", "Which meetings are double-booked?"). Asked about someone outside their scope, it says so in the role's words ("I can only see your own meetings — for Aarav's, ask HR.") and never answers with a different meeting; with AI on, the reply is that line word for word. The eval set has 8 calendar questions, 3 of them out of scope. The same holds beyond meetings: a question about another joiner's health, tasks, feedback or pulses outside the asker's scope gets a fixed, role-worded refusal before any search or model call ("I can only answer about you — for Rohan, ask your manager or HR."), with mode `rules` (not "AI offline"). Buddies get no pulses, no knowledge-check attempts and no feedback except the buddy notes they wrote — neither in `/api/state` (rows or events) nor in answers, as the pulse card promises "Your manager and People Partner see it". The assistant's tools run on the same scoped snapshot `/api/state` sends, and a parity test (`snapshotScope.test.ts`) checks every tool answers the same from it as from the full database.

## Arrival & relocation support

`src/lib/arrival.ts` (rules + curated guide), `src/lib/agents/arrival.ts`, `src/lib/server/arrival.ts`, `src/lib/server/maps.ts`, `src/components/Arrival.tsx`, migration `015_arrival.sql`.

- **Relocation kit (pre-joining).** The joiner says which city they live in now, whether they'll relocate, and (optionally) a rough commute. Relocating, or joining from outside Delhi NCR → a kit on their page: 6 real areas near the Gurugram office (DLF Cyber City) with typical metro / cab minutes, PG and shared-flat rent ranges and the nearest metro — a curated guide, labelled "Guide — verify before booking"; "Directions to office" and "Open in Google Maps" links (Google Maps URLs, no API key); a side-by-side compare of 2–3 areas; Day-1 directions and the nearest metro. The answers are only seen by the joiner (server-only table, no city in events).
- **Buddy call.** The Journey agent proposes a buddy task "Call <name> before Day 1 about accommodation" (a plan change the manager approves).
- **Ask Pravah** answers "where should I stay near the office?" from the guide (a joining document, `doc_relocation`) and cites it.
- **Live Maps (optional).** With `GOOGLE_MAPS_API_KEY` (server only) the kit shows live commute times (Distance Matrix) and nearest stations (Places), with Google Maps attribution, kept in memory for at most an hour and never stored. Without the key joiners see "Typical figures from HR — live commute times aren't switched on." (the key itself is only mentioned here). Commute figures follow the distance: under 3 km the kit shows walk and auto/cab times, never a metro time; metro times appear only where the metro actually helps (MG Road, Sector 56). Each area's "Directions to office" opens Google Maps in the sensible mode: walking for DLF Phase 3, driving for short-to-medium hops and areas without a useful metro, transit for MG Road and Sector 56.
- **Arrival support (Weeks 1–4).** Daily check-in times are demo data, labelled so in the UI (in real life the HRMS, e.g. Keka) — no GPS, no location tracking. Rule: late (after 09:45) on 3 or more of the last 5 workdays in the first 4 weeks **and** (relocated recently **or** a commute of an hour or more) → the Follow-up agent drafts a supportive buddy check-in for approval, never a warning or a penalty. The manager sees "Arrival help suggested" — never times, no late list, no ranking. HR sees department patterns only, from 3 joiners in weeks 1–4 ("Not enough to show" below that). The joiner sees their own times. It shows in the Control Room as part of Follow-up's run. Nothing here touches tasks, so the brief's progress is unchanged (tested).

### Why pods are cooperative, not competitive

New joiners are already anxious about measuring up; a leaderboard would turn onboarding into a race and punish the people who most need support (often for reasons outside their control — a late laptop, a travelling manager). So pods have **shared** milestones only: a phase counts when *everyone* in the pod has finished it, and the celebration goes to all of them. There are no leaderboards, rankings or individual comparisons anywhere (tested), HR sees pod-level completion only, pods are listed by joining date (never by completion), the app prescribes no social activities, and opting out is private.

## Your first 90 days — AceVector's reference plan

`src/data/plan.ts` (the 22 activities: titles, phases, timings and "what to expect" lines exactly as AceVector's reference plan, on every department template; department job training keeps its own title), `src/lib/journeyView.ts` (pure: timing labels, timeline columns, status chips, "You are here", By Day 90), `src/lib/planAi.ts` (one AI line per activity and a `live` flag), `src/components/FirstNinetyDays.tsx`.

- **Where:** the top of `/joiner` (before Day 1 too): a welcome ("<First name>, welcome aboard!"), four pillars, the journey table and "By Day 90, you will…". Managers open the same table from **First 90 days** on each joiner card; HR from the selected person in Risks & onboarding health.
- **The table:** phase bands (Pre-onboarding / Onboarding / Post-onboarding); columns Activity · What to expect · What Pravah's AI does · Before D1, W1, W2, W3, W4 (to Day 30), D31–60, D61–90 (Post-Day-90 surveys sit in the last). Bars span the columns an activity covers and take its status colour. Each row has the joiner's chip: Not started / In progress / Completed, Verified when evidence applies, Overdue in red (the same overdue rule as everywhere). The current column is marked "You are here". A row's title opens its task (with its evidence panel).
- **What Pravah's AI does:** shown only for rows whose `live` is true — today joining documents (missing-document reminders), success measures (expectations check), readiness, business orientation and POSH & PII (knowledge checks with scenarios; compliance escalation), buddy lunch and KRA (meetings, reschedules, reminders), support directory (Ask Pravah), department job training (knowledge checks), both surveys (health, recommendations, Analyst, review pack) and the 90-day review pack. The other 10 rows show "—" until they ship.
- **Map | Table:** the journey as the game-style map (below) or the table (`src/components/JourneyMap.tsx` holds the views and the stop / mystery-box popovers the map uses; the rules are in `src/lib/journeyMap.ts`). Joiners open on the map, managers and HR on the table; the choice is remembered in localStorage. Managers (joiner card) and HR (person panel) open it from **First 90 days**: the Map tab is that joiner's mini-map, opening the same full-screen map — their pin, route to their next objective, fog, chests and Objectives list — view-only: popovers and tasks open, but a task shows its details without controls ("View only here"), and nothing in the map writes. The map opens above that window (z 55; popovers 57, its task 58) and Esc closes only the map. The table stays the accessible alternative. Front-end only: no data, seed or API changes.
- **Mystery boxes:** after pre-joining, Day 30 go-live, Day 45 and Day 90. A box opens only when every activity up to its milestone is completed, and reveals something real from `src/data/milestoneRewards.ts`: a tip from a (fictional) past joiner in the same role, the welcome kit, the joiner's own Week-4 cohort invite, the 90-day certificate (Demo). No points, scores or comparisons.
- **By Day 90:** Know the business · Know your people · Own your role · Be ready to make an impact, four reference activities each; the ring is (completed + ½ in progress) ÷ the joiner's tasks for them.
- **Data:** the five percentages and the brief's scenarios are unchanged; `npm run check:progress` also prints the scenario checks (`src/lib/seedCheck.ts`). Each joiner has a Week-4 cohort meeting (Sneha missed hers and joins the next session, with Priya's — one session, not a clash).

## Recommended for you — adaptive learning

`src/lib/recommend.ts` (pure rules), `src/lib/server/recommendations.ts`, `src/app/api/recommendations/route.ts`, `src/components/Recommended.tsx`. Computed at read time from rows that already exist: no new table, no proposal. Up to 3 items, in this order:

1. **Refresher** — a failed or retried knowledge check: the document section(s) behind the questions the joiner got wrong (questions and answers stay on the server).
2. **Topic** — a pulse or Day-30/90 survey of 2/5 or less in the last 35 days that mentions a topic (who to ask, POSH, data handling, leave, IT access, conduct) → that document.
3. **Buddy chat** — "Not really" to "someone to ask for help" in a recent pulse (or a low signal that mentions the buddy).
4. **Next** — otherwise the next learning item for the plan and journey day (`paced.ts`), then the next open training / overview / shadowing task in the department plan.

Each item has a one-line "Why" built from the data ("You missed 2 questions on leave in the Business Orientation check (2 attempts)."), in the joiner's voice and the manager's (the manager's joiner card shows the top one, the rest on hover). The small model may reword the joiner's line only, in one batched call; a rewording is used only if it keeps exactly the same numbers, is short and has no gendered pronoun, and is cached under a hash of the rules line. AI offline or a failed check → the rules text. Scope: joiner their own, manager their joiners, HR everyone, buddies none.

## AI did this for you — work summary

`src/lib/workSaved.ts` (the minutes per task, in one place, and the counting), `src/lib/server/workSaved.ts`, `src/app/api/work-saved/route.ts`, `src/components/AiWorkCard.tsx` (top of the HR overview). HR only, read-only. Over the 7 days up to the demo's today: reminders, plan changes and reschedules drafted (proposals by `created_on`), knowledge checks written & graded (`quiz_attempts.on_date`), anonymous questions answered by the AI, at-risk joiners flagged (non-"on track" bands in the agent runs of the window), items auto-approved by Autopilot (`nudge.auto_approved`). Ask Pravah answers (`ai_calls`, feature assistant, outcome ok, with a reply, asked by a person — setup scripts run as "system" — counted once per question per day, since one answer can take several calls) and scenarios written after the seed carry only the real time, so they count over the last 7 real days. Minutes per task: reminder 5, plan change 15, knowledge check 20, scenario 15, question 5, reschedule 10, risk flag 10, auto-approval 2, welcome email 15, manager brief 30, success measures 30, KRA draft 20 (pre-joining pack drafts count over the last 7 real days, seeded ones excluded); hours = Σ count × minutes ÷ 60, one decimal, labelled an estimate. "You approved N items" counts the viewer's own approvals (people only, not Autopilot or the system); other people's approvals are shown next to it. After the nightly reset it shows about 2 hours (11 reminders, 1 plan change, 1 knowledge check, 1 reschedule, 2 at-risk joiners), plus any Ask Pravah answers from the last 7 real days (on 31 Dec: 12, so about 3 hours).

## Pre-joining pack — AI drafts, a person approves

`src/lib/prejoinPack.ts` (pure: the facts, the rules wording, the call slots via the meetings engine, the checks, the prompt), `src/data/rolePlaybook.ts` (Day-1 basics; per role: first projects, 30/60/90 outcomes, KRA areas, what to watch for, IT tools — fictional company data), `src/lib/server/prejoinPack.ts`, `src/app/api/pack/route.ts`, `src/components/PrejoinPack.tsx`, migration `026_ai_drafts.sql`.

- **What it writes** (one draft per pre-joining activity, table `ai_drafts`: kind, content, status draft / edited / approved / sent, generated_by llm / rules, model, approved_by, KRA confirmation): the **welcome email** (Day-1 time, venue and meetings, documents to bring, manager and buddy, first-week outline), the **manager brief** (who, first week, first projects, what to watch for), **success measures** by Day 30 / 60 / 90 from the role, **KRAs** (3–5, built from the approved success measures), the **manager & buddy calls** (slots before Day 1 from the meetings engine, never from a model; approving books them without double-bookings) and the **IT readiness reminder** (prepared for 5 days before Day 1).
- **The AI and its checks.** One batched call (`agents` feature) writes the text drafts. A draft is used only if every person's name, date and time in it comes from the joiner's data (`checkDraft`: nobody from the directory outside the pack, no unknown name after a greeting or "with"/"meet", dates and times only from the plan) and it has the right shape (the joiner's name, the role, Day 30/60/90, 3–5 KRAs, "Demo — not really sent" on the IT note). Anything else, AI offline included, is the rules wording; a failed check is marked in the AI audit. The UI badges each draft **AI-written** or **Rules** ("written by rules (demo seed)" for the seed).
- **When.** HR's **Add new joiner** drafts the whole pack before answering (the demo moment). The agent run fills in what's missing for any pre-Day-1 joiner — rules only on the nightly reset's run, so the reset makes no LLM call. **Draft with AI** on a pre-joining task (and the KRA task) writes or rewrites that item; a sent draft is never rewritten, and rewriting an approved one puts it back to draft.
- **Approval.** HR and the joiner's manager edit, approve and regenerate; a buddy sees nothing. Approving the welcome email or the IT reminder "sends" it (simulated: "Demo — not really sent"). KRAs can be approved only after the success measures; the joiner then confirms them on their page, where they also see their sent welcome email. **Autopilot** may send only an untouched welcome email (`draftAutopilotClass`), logged as `draft.auto_approved`; the brief, measures, KRAs, calls and IT reminder always wait for a person.
- **The seed.** The five seeded joiners are past pre-joining: each has a rules-written welcome email (sent), manager brief, success measures and KRAs (approved; confirmed where the KRA task is done — Aarav, Rohan), so they can be viewed. Deterministic, reloaded by `demo_reset()`. Percentages and the 14 proposals are unchanged.
- **AI did this for you** also counts welcome emails (15 min), manager briefs (30), success measures (30) and KRA drafts (20) written in the last 7 real days (not the seeded ones), and draft approvals and Autopilot's sends.

## Past-cohort learning — what worked, mentors, readiness, learning plan

`src/data/pastCohort.ts` (the *fictional earlier cohort (demo data)*: 60 past joiners, fixed seed), `src/lib/pastCohort.ts` (pure: success patterns, the number check, mentors, the practice checklist, map tips, the "behind a pattern" check, go-live readiness), `src/lib/learningPlan.ts`, `src/lib/server/pastCohort.ts`, `src/app/api/learning/route.ts`, `src/components/PastCohort.tsx`, migration `027_past_cohort.sql`.

- **Data.** Table `past_cohort` (static reference data; the nightly reset leaves it alone): department, designation, years in role, mentor opt-in, the onboarding record (shadowing finished on day N, shadowing days, buddy and manager calls in month 1, job check first try and score, POSH day, KRA day, mandatory done by Day 30) and outcomes (days to go-live, 90-day review, 30/90-day surveys, still here at 12 months). No personal attributes.
- **Success patterns** (code): for each behaviour, by department and company-wide, the share with a good outcome (review 4+ and retained 12 months) among those who did vs didn't; kept if both groups are big enough (4+ / 3+) and the lift is 1.3× or more. HR may ask the AI for plain-English sentences; each is kept only if every number in it is a computed stat (`validPatternSentence`).
- **Mentors.** Past joiners in the same department who opted in, are still here and reviewed 4+; same role first, then outcome. Joiner: name, role, "mentor". Manager: plus the reason. HR: plus review, check score and shadowing day. **Book shadowing session** (manager or HR) books a `shadowing` meeting through the meetings engine and logs `shadowing.booked`; it is not a proposal.
- **Recommendations.** One extra rule in `recommend.ts` (lowest priority, max 3 kept): behind a pattern (shadowing not started by Day 20, POSH after week 1, KRAs after Day 16) → that step, "Why" naming the pattern and its sample size; if the step is already recommended, its Why names the pattern instead.
- **Go-live readiness** (Day 25 on): mandatory items done by Day 30 (30), check average (20), shadowing (20), manager feedback (15), 30-day survey (15), against the same score for successful past joiners. Ready, or extend by 5 days per missing step (max 15). Only the joiner's manager approves (completes the go-live task) or extends (moves it); events `golive.approved` / `golive.extended`.
- **AI learning plan** (Job-Specific Training): on demand, saved in `learning_plans`; topics must be real sections of the approved learning path, questions grounded word for word; a second model call (`review` feature) checks the questions, else the pre-written check. Rules plan for everyone else.
- **AI did this for you** also counts mentor suggestions (15 min), learning plans generated (45) and readiness assessments (20).

## Outcome learning — Thompson sampling

`src/lib/learning.ts` (pure: decision points, reward rules, stats, the policy), `src/data/pastStrategies.ts` (the starting history: fictional earlier cohort), `src/lib/server/learning.ts` (choices, reward hooks, the ignored sweep, the panel), `src/app/api/outcome-learning/route.ts`, `src/components/OutcomeLearning.tsx`, migration `028_reward_events.sql`.

- **Decision points.** At-risk intervention (buddy check-in / manager 1:1 / refresher & mentor shadowing — it changes the plan change's added session), reminder send time (morning / afternoon) and tone (friendly / firm — firm adds one line), welcome email (short / detailed; the pre-joining pack asks for it, records the choice on the draft as `<draft>#n`, and scores it: sent within 3 working days +1, later or unsent −1, rewritten by a person −1).
- **Choosing.** `planRun` gets the stats (history + live rewards) and calls `chooseStrategy` per proposal key: Beta-Bernoulli Thompson sampling for the low-stakes decisions (`EXPLORE`: send time, tone, welcome email), the best strategy so far with its alternatives listed for the at-risk intervention (rule `best`), seeded by `LEARN_SEED` + decision + key, so a re-run makes the same choice. Each choice is written to `reward_events` (kind `choice`, reward 0) with why. If any strategy at a decision point has fewer than 10 cases, the default is used ("Early signal (small sample)").
- **Rewards** (kind `reward`, one per choice, the first result wins): task done within 3 working days +1 (later −1, `updateTaskStatus`); pulse up +1 / down −1 (`submitPulse`); the matching meeting held +1 (`markMeetingDone`); dismissed by a person −1 (`dismissNudge`), an Autopilot approval undone −1; still undecided — or approved with its task open — 3 working days on, −1 (swept before each agent run).
- **Seed.** The history is tuned so today's favourites are what the agents already do: the reset's run makes the same 14 proposals (test against a fixture) and records 23 choices, none exploring.
- **Views.** AI Control Room › "How the agents learn"; one line on each proposal ("Chose friendly tone: worked 80% across 30 past cases."). HR's AI-did-this card counts learning updates (5 min each, beside the other counts); managers get "AI saved you ≈ X hours this week (estimate)" for their own joiners.

## HRMS connector, morning briefs, skip-level prep, CEO cohort questions, business overview

- **HRMS connector** (`src/lib/hrms.ts`, `src/lib/server/hrms.ts`, `src/app/api/integrations/hrms/new-hire/route.ts`, `src/components/Integrations.tsx`). `POST /api/integrations/hrms/new-hire?platform=keka|darwinbox|greythr|bamboohr|standard` with the platform's payload and the shared secret in `x-hrms-secret` (env `HRMS_WEBHOOK_SECRET`, compared in constant time, never logged or echoed). 503 until it's set, 401 for a wrong secret, 400 with the field errors for a bad payload (checked before anything is written). Adapters map each platform's field names and date formats to one standard payload (name, email, department, designation, manager, joining date, location); department names are normalised (Engineering → Technology, Human Resources → HR…). Then: the add-joiner path (template matched by department + designation → dated, owned tasks; first-90-day meetings placed without clashes; a pod) → the AI pre-joining pack (rules if offline) → manager & buddy call slots proposed for approval → a Coordinator run. Each step is recorded on the event. HR › Tools › **Integrations**: "Connect your HRMS (Keka, Darwinbox, greytHR, BambooHR…)", whether the secret is set, **Simulate new hire** (a sample event built on the server, joining 12 days from the demo's today; no secret needed) and the steps. The nightly reset removes the events and the joiners they created.
- **Morning brief** (`src/lib/briefs.ts`, `src/lib/server/briefs.ts`, `src/app/api/briefs/route.ts`, `src/components/Briefs.tsx`): a "Morning brief" button on every dashboard; an email-style preview and "Send to me (demo)". See [AI.md](AI.md#briefs-skip-level-prep-ceo-cohort-questions-and-the-business-overview).
- **Skip-level talking points**: HR › People › Skip-level conversations, and the manager page's My joiners › Skip-level (for the skip-level manager only); the joiner's page shows a line once they're prepared.
- **CEO cohort questions** (`src/lib/cohort.ts`, `src/lib/server/cohort.ts`, `src/components/CohortQuestions.tsx`): the joiner's question box while their Week-4 Cohort activity is open; HR › Feedback › CEO cohort questions.
- **Business overview** (`src/lib/server/businessOverview.ts`, `src/components/BusinessOverview.tsx`): the joiner's card while they have the activity (Kabir's is pending in the seed); HR › Tools › Business overview.
- **AI column**: Week-4 Cohort, Skip-Level Dialogues and Functional Business Overview are live, 20 of 22. Not live: Welcome & Joining Essentials (no payroll or benefits policy document yet) and Workspace & Systems Setup (raising an IT ticket needs a helpdesk integration).
- **AI did this for you**: also counts morning briefs (10 min), skip-level briefs (30), cohort question groupings (20), HRMS new hires (20) and business-overview summaries or question sets (30), beside the other counts and in the ⓘ tooltip. A manager's card counts their own briefs and the skip-level briefs they hold.

## Autopilot — low-risk proposals

`src/lib/autopilot.ts` (the rules and the classification table), `src/lib/server/autopilot.ts` (the switch and the step after each agent run), `src/components/AutopilotCard.tsx`, `src/app/api/autopilot/route.ts`, migration `024_autopilot.sql`.

- **The switch.** HR › AI Control Room › **Autopilot: low-risk actions**. One settings row (`app_settings`): the browser can read it, only server code writes it, and the server lets only HR change it (403 for anyone else). It is **off by default**, and the nightly reset (`demo_reset()`) and `db:reset` turn it off again, so reviewers always start from the documented state. Each change is logged as an event.
- **What it may approve** (rules, never the LLM): a reminder to the joiner about their own tasks (`overdue`, `policy_ack` and `prejoin`, only when they go to the joiner), and the buddy's settling-in check-in (`arrival_help` to the buddy). **Always a person:** escalations to HR (POSH / compliance), every message to or about a manager, HR, IT or another buddy, plan changes (they change someone's plan and can move deadlines), meeting reschedules (other people's calendars), exits and exit learnings. An unknown kind or reason is never auto-approved. On the seeded demo date that is 3 of the 14 proposals. In the pre-joining pack it may send only an untouched welcome email (`AUTOPILOT_DRAFTS`, `draftAutopilotClass`); manager briefs, success measures, KRAs, call slots and IT reminders always wait for a person.
- **How it approves.** After each agent run (scoped like the run: a manager's run only touches their joiners), each open low-risk proposal goes through `approveNudge`, the same code as a person's click, as `agent:autopilot`. It runs in the same single transaction and writes the same events (`nudge.sent_simulated`), plus one `nudge.auto_approved` event. Messages stay "Demo — not really sent". **People win:** what a person already decided, edited, or undid is left alone, and a person's decision a moment earlier makes Autopilot's write fail (409 → skipped). **Idempotent:** a second run finds nothing to approve, and the cooldown stops the agents re-proposing what was just decided.
- **In the queue.** Auto-approved items sit under "Recently decided" with an **Auto-approved by Autopilot** badge and **Undo**. Undo puts the proposal back to "Waiting" (where a person's 10-second Undo leaves it) in one transaction with a `nudge.auto_approval_undone` event, for anyone who may decide that proposal; Autopilot never takes it again. While Autopilot is on, the always-human items show a **Needs a person** tag.

## Evidence-based completion

A tick isn't proof. Each activity has an evidence rule (`template_activities.verify`, copied onto the task); `src/lib/verification.ts` decides what a status click actually does, and the server enforces it.

| Rule | Activities | How it's completed |
|---|---|---|
| `quiz` | Learning and policy reading (support directory, learning paths, HRMS & ATS, product training) | The joiner opens the linked documents (the task moves to In progress on its own), then passes a knowledge check: **70 %** |
| `quiz_ack` | POSH & PII, business orientation, data-confidentiality sign-off, labour-law basics | As above, **80 %** plus an acknowledgement checkbox |
| `confirm` | Buddy lunch, skip-level, manager & buddy calls (and Journey-agent check-ins) | Joiner marks it done → **awaiting verification** → the owner (buddy or manager) confirms or says "Not yet" |
| `joiner_confirm` | KRA (Performance & Success Alignment) | The manager (owner) marks it done after the goals conversation → **awaiting verification** → the joiner confirms or says "Not yet" (migration `025`) |
| `hr_verify` | Joining documents | Joiner marks it done → HR approves |
| `none` | Everything else | The owner marks it done (self-reported) |

- **Knowledge checks:** the LLM writes a pool of 8 questions per document version, from that document only. Each question cites a section and a quote; zod checks the shape, and the quote and section must appear word for word in the document, or the question is dropped. Fewer than 3 valid questions, no key, a timeout or a 429 → the pre-written bank. Run `npm run quiz:warm` once so every document already has AI questions cached (it survives `db:reset`). Retries are unlimited, and each attempt draws unseen questions first. The correct answers stay on the server (`quiz_attempts` can't be read with the anon key); a failed attempt shows every answer with its explanation and source.
- **Scenario checks** (`src/lib/scenarios.ts`, `src/lib/server/scenarios.ts`). Each attempt is 3 recall questions (above) + 2 short workplace scenarios that test judgement: a 2–3 sentence situation with fictional people and companies, "What should Tara do?", 4 options, exactly one correct, and a one-line reason for every option. Scenarios come from a bank, **never from the AI during a quiz**:
  - *The bank:* for every document a knowledge check uses, 5 sets × 4 scenarios (20). By default `scenario:warm` fills 2 complete sets per document (8 scenarios — enough for rotation); `--sets 5` fills the full bank. `npm run scenario:warm` writes the missing ones with the **setup model** — `qwen/qwen3.8-27b` on Groq (`SETUP_MODEL`; it refuses a live model), so setup never eats a live model's daily quota — (one set per call, each in the AI audit as "Scenario bank (setup)"; not counted against the live daily budget), checks each one — 4 options, exactly one correct, a reason for each, length limits, 2–3 sentences, no emails / phone numbers / ID numbers / web addresses, no well-known real company, and no capitalised name outside a fixed fictional cast (a heuristic: a made-up name at the very start of a sentence can slip through, which is one reason HR reviews them) — asks again up to 2 times for what failed, and stores the rest as **drafts**. Idempotent: re-running fills only gaps. The bank survives `db:reset`.
  - *Approval:* only **approved** scenarios are ever shown. For the demo, setup marks the warmed bank as approved by HR (Meera) with a timestamp — recorded as a **seed approval** (`review_source = 'seed'`), not as a person's check; `db:reset` puts the review state back to that. The joiner's chip says so: "Scenario · written by AI, approved by HR at demo setup", and "Scenario · written by AI, checked by HR" once a person has approved it.
  - *Attempts:* 2 approved scenarios from ONE set, options shuffled per attempt. After a **failed** attempt the next attempt uses the next set (across the task's documents), so a retry is never the same set twice in a row while others exist; an abandoned attempt doesn't move it, and a pass changes nothing. Which scenarios, which set and the option order shown are stored with the attempt, and scoring is on the server; the browser gets no answers, reasons or order before it submits. A document with fewer than 2 approved scenarios in every set → 5 recall questions, no error.
  - *HR review* (`/hr/ai` › Scenario bank, HR only — page, proxy and `/api/scenarios`): per document, approved / draft / rejected counts, then every scenario with its correct option and reasons, and Approve / Reject / Edit. An edit is checked by the same rules (any name allowed) and marked "Edited by a person". A person's approval shows **"Checked by HR"** with who and when (date and time, IST) in the bank, the joiner's chip says "written by AI, checked by HR", and the event log records the approver, the time, and the AI reviewer's verdict and reason at that moment. `db:reset` and the seed approval never overwrite a person's decision.
  - *Who checked them in this demo:* there is no real HR team. The scenarios marked "Checked by HR" were reviewed and approved by the builder of this demo, signed in as the fictional HR user Meera Joshi — acting as HR, not a real HR review.
  - *AI reviewer pass* (`npm run scenario:warm`, same small model): a second call per scenario checks that (a) the situation is logical, (b) exactly one option is clearly correct and follows the document, (c) the correct option doesn't share personal data with vendors or outsiders or use personal accounts, and (d) no other option is also defensible — pass / fail plus one line why. A rules guard catches (c) without a model call. A **fail** sends a seed-approved scenario back to **draft** (never shown to joiners; `db:reset` and the in-memory seed keep it a draft) with the reason in the Scenario bank ("What to fix"); only scenarios that are approved **and** passed the reviewer are ever served — an unreviewed scenario waits, and a set with fewer than 2 such scenarios is skipped (no usable set → all recall questions). HR can still approve a failed one after reading the reason ("Approve anyway" — then it counts as checked by HR and keeps its slot), edit it (it's then reviewed again) or reject it. Failed slots are regenerated until each document again has 2 complete approved sets, POSH, PII & data handling, the support directory and leave first, then the rest. The two scenarios of one attempt never share a fictional name when another pair exists.
- **Trust signals:** completed tasks show **Verified** (quiz, counterpart, HR, survey, or seed) or **Self-reported**. In the health score, a mandatory item completed without its evidence (for example, a manager ticking POSH) counts half. A pass in under 30 s is a **flag** for managers and HR in "Why?" and in HR › "Evidence & knowledge checks": it never costs points and never blocks.
- **Activity:** every attempt is an event ("Sneha Iyer passed the POSH & PII knowledge check (4/5) — Verified"), and so are opened material, confirmation requests, confirmations and send-backs.
- **Reflection:** after a check, the joiner can add one optional line. The Analyst agent reads it as evidence for themes; it's never part of pass/fail.
- **Who confirms where:** managers and HR have "Waiting for your confirmation". Buddies use the manager page in a slim buddy view (`/manager?as=emp_pooja`).
- **Seed:** completions made before the demo date are "verified by seed", so the brief's progress table (75 / 45 / 90 / 35 / 60) is unchanged (tested).
- **Reading gate:** the check unlocks only when the joiner has scrolled to the end of every linked document **and** spent its minimum reading time there (words ÷ 200 wpm, at least 20 s, at most 5 min; adds up across visits). The reader shows "Read 2 of 3 sections" and the reading time; the task shows "Read 1 of 2 documents".
- **Timer:** 2 minutes for the whole check, visible countdown; questions and their options are shuffled from the cached pool, with a fresh set on every retry. At 0:00 it submits what was answered (unanswered questions count as wrong).
- **Integrity signals (recorded, never blocking):** leaving the tab (`visibilitychange`), pasting into the reflection box, finishing in under 30 s, submitting after the limit. Managers and HR see them as neutral lines ("Left the tab 2 times") on the attempt and in HR › "Evidence & knowledge checks". The joiner sees "Take your time with the document — the check is short."
- **Ask in your next 1:1:** after a pass, three short conversation questions from the document appear in the manager's "My responsibilities" card (templates at once; the LLM rewords them after the response, validated and cached per document version). "Mark as discussed" adds a signal to the task's evidence ("Also discussed in a 1:1 with Vikram Singh").
- **Change it:** pass marks, question counts, reading speed, the timer, the fast-pass limit and the half weight are `VERIFY` in `src/lib/verification.ts`; an activity's rule is `verify` in `src/data/plan.ts` (or the `template_activities` row).

## Design system

"Soft neo-brutalism": warm off-white surfaces, ink borders with hard offset shadows, one teal accent, and muted status colours used only for status. Light is the default; dark mode keeps the same structure.

- Tokens and component classes (`.card`, `.btn`, `.btn-primary`, `.chip`, `.input`, `.expand`, `.tip-content`, `.pop-content`) live in `src/app/globals.css`. Fonts, loaded with `next/font` in `src/app/layout.tsx`: Bricolage Grotesque 800 for page titles (−0.02em, 56px on the landing hero, 40px on dashboards), Space Grotesk for section titles, Inter for body text (16px, line-height 1.55), JetBrains Mono for numbers. Secondary text is at least 7:1 against the cream background (8.7:1 for `--fg-2`); Lighthouse accessibility on the landing page is 100.
- Emphasis: `.hl`, a flat teal block behind one or two key words of a page title (a background on a span, so screen readers just read the words). Used on page titles only.
- Motion is restrained: interactive cards lift 2px on hover and press on click (`.card-link`, same feel as the buttons); sections below the fold fade and slide in once on first scroll (`src/components/Reveal.tsx`); nothing loops; everything is static with `prefers-reduced-motion`.
- "On this page" menu on the AI Control Room (`src/components/PageNav.tsx`, `src/lib/scrollspy.ts`; HR, manager and joiner use the sidebar below). Scroll-spy picks the section in the reading zone near the top (first section at the very top, last at the very bottom), updated from an IntersectionObserver and scroll. From 1280px it's a sticky left rail with one sliding ink-bordered pill, a reading-progress line, short labels (full name in the tooltip). Sections can pass an optional `count` badge, used only where the number matches a stat card on the same page (none do today). Below 1280px it's a sticky chip row: momentum scrolling with snap, no scrollbar, edge fades where there are more chips, 44px touch targets, pressed state on pointer-down, the active chip kept centred, and on phones it hides on scroll down and returns on scroll up. Clicking an item smooth-scrolls to the section below the sticky bars (`scroll-margin-top`), moves focus to its heading and pushes the hash, so back / forward work. Checked in Playwright at 1280 and 1920, and at 390 and 412 with touch emulation.
- Joiner navigation and Home (`src/lib/joinerNav.ts`, `src/lib/nextObjective.ts`, `src/components/NextObjective.tsx`): the same sidebar with five groups — Home (Your first 90 days, Today, Recommended for you, Relocation kit), Learn (Learn your role, Business overview, Documents, 90-day journey), People (Your people, Your pod, Joiner Circle, My meetings, Questions for the CEO), Your voice (Surveys, Ask anonymously, Ask Pravah), Progress (Progress, From your pre-joining, Activity). A menu item can show several cards together (`views`: Today = the morning brief, Your first day, Today's 15 minutes, This week); each card's own id still links to it (`#this-week` → `?section=today`), so old anchors, the tour and the landing page's links work. Day-dependent items (recommendations and role learning from Day 1, the relocation kit until Day 28, the CEO question box while the cohort activity is open, the business overview when the joiner has it) are in the menu only on the days the page shows them; a card that has nothing to show gets a calm empty state. Home opens with the **next objective**: rules pick ONE step (overdue first — mandatory, then longest overdue — then what's open, then what's next; items waiting for someone else's confirmation are skipped), with the why, the due date and "Go to task", which opens the task in place; then four chips (progress, overdue, next meeting, days to Day 90). Home shows the mini-map (the full game-style map opens from it); the table is under Learn › 90-day journey with the timeline.
- "What's inside" bookshelf (`src/components/Bookshelf.tsx`, `src/lib/bookshelf.ts`): on the landing page the 12 items stand as books on a teal shelf — spine = icon + title in a colour sampled from the item's illustration, with a slow idle sway and a tilt / slide-out on hover or focus. Click or Enter pulls the book out, turns it to face you and swings the cover open on its hinge: the illustration on the left page, the title, a longer description and "Try it →" (the item's deep link) on the right. ×, Esc or a click outside closes it in reverse and focus returns to the book; Tab is trapped while it's open, arrow keys / Home / End move along the shelf. Plain CSS 3D (perspective, rotateY, translateZ) and the Web Animations API — no 3D library; the feel follows the shelf in the author's own ignition project, the code is new. Below 768px it's a scroll-snap row of covers; with reduced motion the page shows the card grid instead (CSS only, so nothing jumps). Pictures load only when a book opens.
- Game-style journey map (`src/components/WorldMap.tsx`, config and rules in `src/lib/worldMap.ts`, pictures in `public/map/`): on Home › Your first 90 days a 320 × 200 mini-map — a crop of the world around the joiner, their pin, the next waypoint (or an edge pointer towards it), a progress ring and "Press M or click to open map". The full map opens over the page: the world picture with the four regions labelled (Pre-joining Camp, Understand & Connect Town, Build Workshop, Contribute Summit) and their landmarks; a road drawn by code through the 22 stops (coordinates in one config, placed on open grass); each stop's real status and the same popover as before; the joiner's pin at their day and a dashed route along the road to the next objective (the same rule-based pick as Home); fog over the regions not reached yet; the four mystery chests with the same unlock rules and rewards; pan and zoom (below); a collapsible Objectives list (overdue, this week, coming up — a column beside the map on desktop, a bottom sheet on phones) that flies the map to a stop, with overdue tasks that aren't stops counted so it adds up with Home; a compact legend. Map | Table keeps the table one click away; arrow keys walk the stops, Enter opens, M toggles, Esc closes, focus is trapped and returns; reduced motion turns off the glide and the animations. Front-end only; no points, scores or leaderboards. Managers and HR get the same map, view-only (see Map | Table).
  - **Fit, pan and zoom** (`src/components/useMapCamera.ts`, maths in `src/lib/worldMap.ts`): nothing is hidden — on desktop the Objectives list is a column, so the map's area ends where it starts (hidden, the map gets the full width); on a phone the sheet is measured and becomes the map's bottom inset, so fitting, centring and the pan bounds all use the part above it and the pin is never under it. Opening fits the whole world (contain) and then flies to the pin at a comfortable zoom; "Fit map" sits next to "Centre on me"; zoom runs from the whole world to 2.5× that. The bounds let every edge of the picture come 60 px inside the visible area, so every stop (Contribute Summit and the Day 90 trophy included) can be brought into view clear of the buttons, which sit bottom-right over sea (one row on a phone). The camera is one transformed layer (translate3d + scale; will-change only while moving) written in requestAnimationFrame from native pointer events — no React state or re-render while moving; drag has soft edges (rubber band) and gentle inertia; wheel, trackpad pinch and two-finger pinch zoom about the cursor / fingers; double-click or double-tap zooms in. Only the route's dashes and the pin's pulse animate. Phones load the 71 KB picture and switch to the full one only when zoomed in past it; pictures decode async.
  - **Labels**: markers keep their size on screen from 0.75× up and shrink with the map below it, so their layout is checked once. Region labels never overlap a stop or each other and hide when zoomed in close; the pin's "… is here" chip takes the first clear spot around it (above, shifted, higher, below, beside); the "Next objective" label likewise, clear of the pin and its chip, or is left off where the road is too crowded (the stop keeps its dashed ring).
- HR and manager navigation (`src/components/SectionSidebar.tsx`, `src/lib/sectionNav.ts`; the groups in `src/lib/hrTabs.ts` and `src/lib/managerNav.ts`). `/manager` uses the same sidebar with four groups — Overview (What your AI team found, Needs attention, Overdue trend), Approvals (Approval queue, To confirm), My joiners (My joiners, Pending & overdue, Responsibilities, Leaving), Meetings & feedback (Meetings, Recent feedback, Activity) — and opens on Overview › What your AI team found (`/manager?section=approvals`; old `/manager#approvals` links still work). Buddies use the manager page and see only their own sections (To confirm, Your items, Meetings, Activity), with empty groups hidden. `/hr` has one left sidebar instead of tabs plus "On this page": five groups (Overview, People, Feedback, AI, Tools) as an accordion (one open at a time, the group on screen stays open, the shared `Collapse` height animation, instant with reduced motion), and the page shows only the chosen section. The URL says which: `/hr?section=meetings`, so links, refresh, back/forward and the guided tour work; old links (`?tab=people`, `?tab=people#add-joiner`, `/hr#approvals`) open the right section and are rewritten to `?section=`. Counts the page already has (approval queue, things to confirm, upcoming meetings, flagged Circle posts) show as badges next to their sub-item. Keyboard: ↑/↓/Home/End move through the items, Enter or Space opens; headings carry `aria-expanded`, the current sub-item `aria-current="page"`. Below 1280px (and in `/demo` panes) a "Sections" button opens the same list as a slide-in drawer (focus kept inside, Esc closes); on phones it also holds the AI Control Room link. Each group's code still loads lazily and is prefetched when the browser is idle; the loading state already shows the real sidebar, so nothing moves when the data arrives.
- Tooltips and popovers are Radix components in a portal at z-index 50 (`src/components/Tip.tsx`). They are keyboard-reachable, and a tap opens them on touch screens. Recharts tooltips use `wrapperStyle.zIndex = 50` plus `allowEscapeViewBox`.
- Each "ⓘ" button explains what a figure means, how it is calculated and what to do about it. The text lives in `src/lib/explain.ts` and quotes the same constants the rules use, so the explanation cannot drift from the maths.
- Every dashboard opens with a metric strip, followed by sections in priority order. Long lists collapse to the top 3 with a "Show all (n)" button.

## Setup

```bash
npm install
cp .env.example .env.local   # fill in keys; leave Supabase empty to use the in-memory store
npm run db:reset             # applies supabase/schema.sql + supabase/seed.sql to DATABASE_URL (resets all data)
npm run dev                  # http://localhost:3000 · three-pane live sync demo at /demo
npm test
```

If `DATABASE_URL` is empty, paste `supabase/schema.sql`, then `supabase/seed.sql`, into the Supabase SQL Editor. Percent-encode special characters in the database password.

| Script | What it does |
|---|---|
| `npm run db:seed:gen` | Regenerates `supabase/seed.sql` (and `migrations/004_product_journey.sql`) from `src/data/seed.ts` |
| `npm run db:reset` | Regenerates the seed, then drops, recreates and seeds every demo table; keeps `quiz_cache`, `scenario_bank`, `ai_cache`, `ai_usage` and `ai_calls` (AI output, real quota use, the AI audit) |
| `npm run db:migrate` | Applies `supabase/migrations/*.sql` to an existing database without touching data; `npm run db:migrate -- 030` applies only the migrations whose names start with 030 (use this for a new one on the live database: a full replay stops at 005, whose old check on `tasks.verify` predates 025) |
| `npm run quiz:warm` | Uses the setup model (`SETUP_MODEL`, default `qwen/qwen3.8-27b`), never a live model; stops at `SETUP_DEADLINE`. Generates and caches AI knowledge-check questions for every quiz-type document, one at a time with retry + backoff on 429s; prints which documents have AI questions cached; also caches 2-minute summaries and attention insights. `db:reset` keeps this cache |
| `npm run scenario:warm` | Fills the scenario bank with the setup model (`qwen/qwen3.8-27b`, never a live model; stops at `SETUP_DEADLINE`): by default the first 2 complete sets per knowledge-check document (enough to rotate), `--sets 5` for the full 5 × 4, validated and retried; then marks unreviewed drafts as approved by HR at demo setup (a seed approval — `--no-seed-approve` leaves them as drafts). `--export` also writes the bank to `src/data/scenarioBank.json` for the in-memory store; `--skip-generate` makes no AI calls. If the provider says its limit resets in more than 2 minutes (e.g. Groq's requests-per-day cap), it stops and leaves the gaps for the next run. `db:reset` keeps the bank. Then the AI reviewer pass over unreviewed scenarios (failed → draft with the reason; `--force-review` re-checks all, `--wait` waits out a provider limit, `--no-review` skips it); only scenarios the reviewer passed are seed-approved |
| `npm run chips:warm` | Pre-warms each role's suggested Ask Pravah questions for the demo people (the five brief joiners, their managers and buddies, HR) against the seed data, with the setup model; `--people id,id` to choose, `--force` to redo. Personal answers are served live only while their data is unchanged, so they survive `db:reset`. Stops at `SETUP_DEADLINE` |
| `npm run check:progress` | Prints each joiner's progress, health and band from the live database, computed exactly like the dashboards, and fails if progress differs from the brief (75 / 45 / 90 / 35 / 60) |
| `npm run check:realtime` | Measures Realtime latency and checks that anon writes are blocked |
| `npm run db:inspect` | Shows Realtime publication membership, anon grants and RLS policies |
| `npm test`, `npm run lint`, `npm run typecheck` | Quality gates |

### Environment variables

| Name | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser + server | Publishable key (read-only through RLS, Realtime) |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Secret key for writes |
| `LLM_PROVIDER` | server | `groq` · `gemini` · `anthropic` (not wired: reports AI offline) · `none` |
| `GROQ_API_KEY` | server | When `LLM_PROVIDER=groq` |
| `GEMINI_API_KEY` | server (optional) | Gemini free tier as the last model in every chain (or the only provider with `LLM_PROVIDER=gemini`); `GEMINI_MODEL` defaults to `gemini-2.5-flash` |
| `SETUP_MODEL` | scripts | The only model setup scripts use; default `qwen/qwen3.8-27b`; a live model is refused |
| `SETUP_DEADLINE` | scripts | Setup scripts stop at, and refuse to start after, this time; default `2026-12-31T12:00:00+05:30` |
| `LLM_MODEL` | server | Model name; default `openai/gpt-oss-120b` on Groq |
| `LLM_MODEL_SMALL` | server | Small model for the Helpdesk agent and document fixes; default `openai/gpt-oss-20b` on Groq |
| `AI_DAILY_CALL_LIMIT` | server | Global LLM calls per day before everything falls back to rules; default 600 |
| `LANGFUSE_PUBLIC_KEY` · `LANGFUSE_SECRET_KEY` · `LANGFUSE_HOST` | server (optional) | Send AI audit traces to Langfuse (OpenTelemetry) as well. Both keys turn it on; `LANGFUSE_HOST` is optional (default `https://cloud.langfuse.com`; `LANGFUSE_BASE_URL` / `LANGFUSE_BASEURL` also accepted) |
| `LETTER_SIGNING_SECRET` | server (needed to issue letters on the live database) | HMAC secret for letter verification codes (at least 32 random characters). Set only in `.env.local` and Vercel, never committed. Without it the live site refuses to issue (503); memory mode uses a random per-process secret |
| `GOOGLE_MAPS_API_KEY` | server (optional) | Live commute times (Distance Matrix) and nearest metro (Places) in the relocation kit. Without it the kit uses the curated guide and says so. Never sent to the browser |
| `DATABASE_URL` | local scripts only | Postgres connection for `db:reset` / `db:migrate`; not needed on Vercel |
| `HRMS_WEBHOOK_SECRET` | server only (Vercel) | Shared secret for the HRMS new-hire webhook (`x-hrms-secret` header). At least 32 random characters. Without it the webhook answers 503; "Simulate new hire" still works |
| `CRON_SECRET` | server only (Vercel) | Protects the nightly demo reset (`/api/cron/demo-reset`). Vercel Cron sends it as `Authorization: Bearer …`; at least 16 random characters. Without it the reset never runs |
| `TIME_SLIDER_MODE` | server (optional) | `shared` makes the time slider move the shared clock for everyone (the old behaviour, for a local run). Default: a per-browser preview |

### Deploy (Vercel)

Import the GitHub repo in Vercel (framework: Next.js, default build command) and add the env vars above, except `DATABASE_URL`. The app reads no local files at runtime. Agent routes use `maxDuration = 60` and `after()` for follow-up runs. Use Supabase in production: the in-memory fallback isn't shared between serverless instances.

**Nightly demo reset.** `vercel.json` schedules `GET /api/cron/demo-reset` at `0 22 * * *` (UTC, about 3:30 AM IST; on the free plan Vercel may run it any time within that hour). With `CRON_SECRET` set, Vercel sends it as a bearer token; the route refuses anything else (401, or 503 while `CRON_SECRET` isn't set). It calls `demo_reset()` (`supabase/migrations/019_demo_reset.sql`, also in `schema.sql`): in one transaction it empties every demo table and reloads the seed — the same data as `db:reset` — keeping the scenario bank (a person's own review decisions too), the AI audit, usage and caches. Then it runs the agents once and checks the five brief joiners are back at 75 / 45 / 90 / 35 / 60.

## Live change playbook

Each change below was checked against the current code; the named tests cover it.

### a) Flag a missed POSH training
- **Where the rules live:**
  - `src/lib/health.ts › HEALTH` — mandatory-overdue penalty `MANDATORY_BASE`, `MANDATORY_DAYS_PER_POINT`, `MANDATORY_MAX`
  - `src/lib/agentRules.ts › AGENT_RULES` — `ESCALATION_DAYS` = 3, `ADAPT_MANDATORY_DAYS` = 7
- **How it shows up:** POSH & PII Training is `mandatory` with tags `compliance`, `posh`, due Day 7.
  1. Once overdue, it costs health points, shown as its own "Why?" line.
  2. The Follow-up agent proposes a friendly reminder to the joiner.
  3. After more than 3 days it proposes an **escalation to HR** (never sent automatically).
  4. After more than 7 days the Journey agent proposes a plan change: buddy check-in, and Functional Business Overview moved to after POSH.
- **To show it:** at the demo date Sneha is on Day 31: HR › **Run agents now** → agent board → queue. (HR › Time slider previews other days in your browser.)
- **To make POSH stricter:** lower `ESCALATION_DAYS`, or add `posh` to a rule in `nudgeCandidates`. Tests: `src/lib/agents/agents.test.ts`, `src/lib/health.test.ts`.

### b) Respond to negative Day-30 feedback
**On the live demo** (no setup): the Day-30 survey can be answered again once it's submitted. The latest answer counts everywhere (health, the adaptive journey, the expectation check, briefs, go-live readiness); earlier answers stay in the feedback history.
1. Switch to **Rohan** (Day 84, Day-30 survey rated 5, on track) › Feedback & surveys › 30-Day Survey › **Update my answers**. Rate 2 and add a comment ("Since the team change I don't know who to ask").
2. Submitting starts a small agent run for Rohan: the Risk agent reports him, and the Journey agent proposes a **Buddy check-in (30 min)** with Pooja.
3. Manager pane (**Ananya**) › Approval queue › the plan change → **Add to Rohan's plan** (10-second Undo). The task appears in Rohan's journey with "Adapted by Journey agent".
4. The nightly reset puts Rohan's survey back to the seed (one answer, 5/5).
- **The threshold:** `AGENT_RULES.ADAPT_SURVEY_MAX` (2). Only the Day-30 survey can be answered again (`rules.ts › surveyResubmittable`); the Day-90 one closes the journey. Tests: `timeline.test.ts › playbook (b) on the live demo date`, `rules.test.ts`.
- **At another date** (local run, `TIME_SLIDER_MODE=shared`): HR › Time slider › follow Aarav › Day 31, then Aarav answers the survey for the first time. Test: `timeline.test.ts › playbook (b)`.

### c) Adapt the journey for a Product employee
1. HR › **Add new joiner**: department `Product` (or any designation containing "Product Manager"), manager Kavya Rao, buddy Arjun Menon, joining date today + 3.
2. The Journey agent picks **Product 90-day plan** and creates 26 tasks, including Roadmap & Metrics Walkthrough (manager), Product Discovery Shadowing (buddy), Customer Interview Sit-in and PRD Writing Practice.
3. The pre-joining check proposes reminders to IT, Kavya and Meera.
4. HR › Journey templates › Product shows the rows.
- **Add or edit an activity:** edit `VARIANTS › tpl_product › extra` in `src/data/plan.ts` (key, phase, title, owner_role, start_day, end_day, tags), then `npm run db:seed:gen` and either `npm run db:migrate` (adds missing rows) or `npm run db:reset`. Or edit the `template_activities` row in Supabase directly; new joiners get it immediately.
- **Change matching:** edit the template's `match_rules`.
- Tests: `src/lib/server/joiners.test.ts`. "Remove demo joiner" cleans up.

### d) Change an escalation threshold or add a follow-up rule
- **One place:** `src/lib/agentRules.ts`.
  - Thresholds are in `AGENT_RULES`: `ESCALATION_DAYS`, `MILESTONE_DAYS`, `PREJOIN_DAYS`, `ADAPT_SURVEY_MAX`, `ADAPT_MANDATORY_DAYS`, `REPROPOSE_COOLDOWN_DAYS`, `MAX_MESSAGES`. The ⓘ texts quote them, so the UI explanation updates too.
  - **New rule:** add a block to `nudgeCandidates()` that pushes a `Candidate` (reason = unique key, recipient, signals, template text). Idempotency, the approval flow, LLM wording and the board line come for free.
- **Tests to update:** `src/lib/agents/agents.test.ts` (e.g. the escalation test uses `ESCALATION_DAYS`), and add one test for the new rule.

## Brief checklist

Status key: ✅ built.

### A. New Joiner dashboard (`/joiner`, `src/components/JoinerDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| Personalised journey timeline, pre-joining → Day 90 | ✅ | "Your 90-day journey": phase Gantt with 3 lanes, week axis, today marker and hover cards (`Gantt.tsx`); plan changes show "Adapted by Journey agent" |
| This week's tasks with Not started / In progress / Completed | ✅ | "This week": compact rows, tap to expand, joiners update their own tasks (`TaskList.tsx`) |
| Progress + "By Day 90" outcomes | ✅ | "Progress" donut (`charts.tsx`) and "By Day 90": 4 outcome bars from tagged activities (`rules.ts › outcomeProgress`) |
| Documents, policies, learning | ✅ | "Documents & learning": grouped, searchable, shows which activity links each doc |
| Manager and buddy | ✅ | "Your people" |
| Day-30 / Day-90 surveys | ✅ | "Feedback & surveys": cards that are locked, open or done; opens on Day 31 / 91 (`rules.ts › surveyOpen`); the Day-30 survey can be answered again ("Update my answers": the latest counts, earlier answers kept) |
| Feedback received | ✅ | "Feedback & surveys" › Feedback you received |
| Assistant | ✅ | "Ask Pravah": role-aware, tool-calling, grounded answers with sources (`Assistant.tsx`) |
| Evidence-based completion | ✅ | Knowledge checks, buddy / manager confirmation, HR approval; "Verified" / "Self-reported" on every completed task (`Verification.tsx`) |
| Weekly pulse | ✅ | "How was your week?" card (`Pulse.tsx`, `POST /api/pulse`); feeds health as a signal; "did you have someone you could ask for help?" feeds the belonging signal |
| Expectation check (pre-joining + Day 30) | ✅ | "Before you start: what do you expect?" card and pre-joining checklist row; the Day-30 survey asks again (`Checkins.tsx`) |
| Week-1 check-in and Day-60 survey | ✅ | "Feedback & surveys": four checkpoint cards, open / locked / done (`checkins.ts`) |
| Today's 15 minutes | ✅ | Learning released by journey day (`Paced.tsx`, `paced.ts`) |
| 2-minute document summaries | ✅ | Top of every document, above the full text (`shared.tsx › DocViewer`, `GET /api/docs/summary`) |
| Your pod | ✅ | Members, roles, teams, contacts; shared milestone celebration; private opt-out (`Pods.tsx`) |
| Day-1 readiness (pre-joiners) | ✅ | "Your first day" before Day 0: countdown, address + map, who meets you, schedule, bring list, checklist, `.ics` download (`Readiness.tsx`, `ics.ts`) |

### B. Hiring Manager dashboard (`/manager`, `src/components/ManagerDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| My joiners with progress and milestone status | ✅ | Joiner cards: progress, health with "Why?", next milestone, overdue count |
| Pending / overdue | ✅ | "Pending & overdue": grouped by joiner, top 3 most urgent, "Show all (n)" |
| My responsibilities (KRA, buddy coordination, role shadowing, feedback) | ✅ | "My responsibilities": one card per joiner, 4 rows, one-click update |
| Update task status | ✅ | Expanded task row › status control; server checks permissions (`permissions.ts`) |
| Add feedback | ✅ | "Add feedback" on each joiner card and in the responsibilities card; shows live on the joiner and HR views |
| Who needs attention and why | ✅ | "Who needs attention" (rules, `attention.ts`) with a one-line insight per joiner ("AI insight" or "Rules", `attentionInsight.ts`); the assistant answers "Who needs attention?" in words |
| Approval queue for nudges and plan changes | ✅ | "Approval queue" + "Agent board", scoped to their own joiners (`Agents.tsx`); header badge with the count |
| 90-day review pack | ✅ | "90-day review coming up" callout and "Prepare 90-day review" on the joiner card → `/review/[id]` (`ReviewPack.tsx`) |
| Pulse trend | ✅ | "Weekly pulse" row on each joiner card |
| Expectation check + success measures | ✅ | "Expectations" row on each joiner card → status, quoted differences, AI or rules summary, and the success-measures form (`Checkins.tsx`, `POST /api/expectations`) |

### C. HR dashboard (`/hr`, `src/components/HrDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| Organisation overview | ✅ | "Organisation overview": stats, health bands, overdue trend |
| Phase-wise completion (employee × Pre / Onboarding / Post) | ✅ | "Phase-wise completion" heat-map with hover details |
| Pending & overdue | ✅ | "Pending & overdue" |
| Feedback & survey insights | ✅ | "Feedback & survey insights": all four checkpoints (Week 1, Day 30, Day 60, Day 90) and the expectation check per joiner, plus themes with evidence quotes from the Analyst agent |
| Onboarding pods | ✅ | "Onboarding pods": pod-level completion only, move between pods (`Pods.tsx`, `POST /api/pods`); pod lunch proposals in the approval queue |
| Risks & onboarding health | ✅ | "Risks & onboarding health": ranked list, gauge and "Why?" (`health.ts`) |
| Department trends | ✅ | "Department trends": stacked bars |
| AI summary & recommended interventions | ✅ | Labelled "Analyst agent" when the LLM wrote it, "Standard draft" otherwise |
| Approval queue + agent board | ✅ | Everything, for every joiner |
| Add new joiner | ✅ | "Add new joiner" (`AddJoiner.tsx`, `POST /api/joiners`): template picked, tasks generated, agents run; "Remove demo joiner" |
| Journey templates (templates are data) | ✅ | "Journey templates", read-only (`Templates.tsx`) |
| 90-day review pack | ✅ | Callout under "Since your last visit" and in the risk panel; `/review/[id]`, AI summary labelled "check before use", Download as PDF |
| Anonymous questions: AI-first triage, HR approves | ✅ | "Anonymous questions" tabs Needs HR / Held / Answered / Hidden, Me-too sorting, AI drafts (`AnonQuestions.tsx`) |
| Question insights | ✅ | Topic counts for all questions incl. AI-answered, top recurring, document gaps |
| Content gaps | ✅ | "Content gaps": documents that may be unclear (most-missed questions) + recurring questions (`HrInsights.tsx`) |
| AI usage | ✅ | HR › AI Control Room (`/hr/ai`): "AI usage" (calls vs limit, cache hit rate, tokens, fallbacks, by feature), every AI call with masked previews, agent run traces (`AiAudit.tsx`, `GET /api/ai-audit`); see "AI audit & observability" |

### Shared / platform
| Brief item | Status | Where |
|---|---|---|
| Supabase as single source of truth, RLS, anon read-only | ✅ | `supabase/schema.sql` |
| Realtime sync across dashboards (live) and "Live" pulse | ✅ | `src/lib/client/data.tsx`. A change from someone else shows as a toast in the bottom-left (fades after 3 s, at most 2 stacked), so the header never changes width. `/demo` shows Joiner, Manager and HR side by side; each pane can be expanded or collapsed. |
| In-memory fallback with 2 s polling; footer shows the mode | ✅ | `src/lib/server/store.ts` |
| Every write creates an `events` row; Activity panel | ✅ | `src/lib/server/actions.ts`, `shared.tsx › ActivityPanel` |
| zod validation on API routes | ✅ | `src/app/api/*`, `src/lib/server/http.ts` |
| Light/dark theme, works at 390 px | ✅ | `ThemeToggle.tsx`, `globals.css` |
| Readable type scale and touch targets | ✅ | Body 16 px, meta 14 px, card titles 19 px, section titles 26 px, page title 42 px; buttons and status controls at least 40 px; clear primary vs secondary buttons |
| Section menu, guided tour, "Since your last visit" | ✅ | `PageNav.tsx`: sticky section menu (left rail from 1280 px, chips below), a first-visit welcome per role (3 plain bullets, dismissible, “Show me around” starts the 4-step tour; remembered in `localStorage`, "Take the tour" in the footer), and a line listing changes since your last visit. Loading skeletons; a short animation when a task becomes Verified (none with reduced motion) |
| Plain language | ✅ | Landing page with role buttons, three 2-minute scenarios and “What’s inside”. `src/lib/plainLanguage.test.ts` scans what joiners, managers and HR see (not the AI Control Room) for technical words (LLM, tokens, fallback, JSON, env names, file paths…), section subtitles over 12 words and “Submit”/“OK” buttons |
| Time-travel consistency | ✅ | `src/lib/timeline.ts`: moving the date back hides later feedback, completions, plan changes, proposals, runs and events |

### AI features
| Brief item | Status | Where |
|---|---|---|
| Health score 0–100 with "Why?" | ✅ | `src/lib/health.ts`, `HealthBadge` / `WhyList` in `ui.tsx` |
| Role-aware assistant with tool calling | ✅ | "Ask Pravah" button on every dashboard (`Assistant.tsx`), `/api/assistant`, `src/lib/assistant/` (tools, loop, fallback) |
| Grounded policy answers from `documents` | ✅ | `src/lib/docs/search.ts` (BM25 + grounding check); sources open the document |
| Anonymous questions with AI-first triage, private document answers, HR-approved FAQ, Me too merging, Held tab, rate limits and safety routing | ✅ | "Ask HR anything, anonymously" (`AnonQuestions.tsx`, `src/lib/triage.ts`, `src/lib/server/anon.ts`, `/api/questions/*`); see the section above |
| Helpdesk agent on the agent board | ✅ | `agents.ts`, "Helpdesk: …" lines in plain English |
| AI usage controls | ✅ | Rules first, answer cache, model tiers, per-user limits, daily budget; see "AI cost & limits" |
| Integrity-friendly knowledge checks: reading gate, 2-minute timer, shuffled questions, integrity signals, 1:1 prompts | ✅ | `src/lib/verification.ts` (`readingGate`, `integrityLines`), `src/lib/talk.ts`, `Verification.tsx`, `shared.tsx › DocViewer` |
| AI-generated learning (knowledge checks) | ✅ | `src/lib/quiz.ts`: 4–5 multiple-choice questions written by the LLM only from the linked approved documents, validated with zod and a word-for-word quote check, cached per document version; pre-written bank as the fallback (`src/data/questionBank.ts`) |
| HR insights (themes and evidence) | ✅ | Analyst agent (`agents/insight.ts`) feeds HR › "AI summary & interventions": labelled "Analyst agent" when the LLM ran, rules fallback otherwise |
| Agentic onboarding | ✅ | Six agents: rules decide, AI writes and explains — Coordinator + Journey, Follow-up, Risk, Analyst, Helpdesk (`src/lib/agents/`, `src/lib/triage.ts`); agent board and approval queue on the HR and manager dashboards (`Agents.tsx`) |
| Deterministic fallback and "AI offline" badge | ✅ | `src/lib/assistant/offline.ts`; badge in the assistant header and on each fallback answer |

### Innovation
| Brief item | Status | Where |
|---|---|---|
| Time slider, Day −7 … Day 95 | ✅ | HR › "Time slider" (`TimeSlider.tsx`, `POST /api/clock`): a per-browser preview computed on the server; write actions are off while previewing |
| Dynamic personalised onboarding (adaptive journey) | ✅ | Journey agent proposes a buddy check-in and moves Functional Business Overview after POSH when the Day-30 survey ≤ 2 or a mandatory item is > 7 days late; approval updates the plan live in every pane |
| Pre-joining readiness check | ✅ | `agentRules.ts › prejoinCandidates`; demo: add a joiner 3 days ahead → reminders to IT, manager and HR |
| Product journey template | ✅ | `src/data/plan.ts › tpl_product` (department Product or designation contains "Product Manager") |
| Agent team + agent board | ✅ | See "Agent team" above |

### Deliverables
| Brief item | Status | Where |
|---|---|---|
| GitHub repo | ✅ | `AnupamMI/pravah-onboard` |
| Tests (40+) | ✅ 1137 | `src/**/*.test.ts`: rules, health and its "Why?" sum, permissions, document search and grounding, assistant tools, agents (idempotent runs, guards, approvals, plan changes), time travel, joiners, verification and knowledge checks, review pack, pulse, `.ics`, anonymity and triage, caching and AI budgets, model fallback chain, atomic writes and 409s, AI audit and PII masking, AI Control Room, seed progress as the dashboards compute it, plain-language copy limits |
| Vercel deploy | ✅ | Live at https://pravah-onboard.vercel.app (auto-deploys from `main`) |

## What I'd do with 2 more days

1. **Roll out real login.** The code is built in [draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1) (Supabase Auth, per-role RLS keyed to `auth.uid()`; 1137 tests on the branch, 71 for RLS and 33 for auth). Not done: applying its migration to a staging copy, turning on the Google / Microsoft providers, checking Realtime under the new policies, then merging and deploying.
2. **A controlled test of adaptive vs a fixed onboarding plan:** half the joiners on today's adaptive plan, half on the fixed 22-step plan, compared on the same outcomes (time to go-live, Day-30/90 survey, 12-month retention), so the benefit is measured, not assumed.
3. **Contextual learning by role and stage:** today's learning is a multi-armed bandit (which strategy works on average); next, learn per joiner type (role, department, journey stage), using the logged choice probabilities to evaluate it offline before it changes anything.
4. **Real delivery** of approved nudges (Slack webhook / email) behind a feature flag, with delivery receipts in `events`.
5. **Anonymous token at the edge:** a daily-rotating salted token issued by middleware, so the anonymous throttle never sees a network address at all.
6. **Evaluation sets beyond Ask Pravah** (which has one): Helpdesk agent examples, review packs and morning briefs, checked in CI for grounding, routing accuracy and tone.
7. **Template editor** in HR with versioning, so a running joiner's plan isn't changed by a template edit.
8. **Calendar integration** (real invites instead of an `.ics` download).
9. **History table for task changes** so time travel can also undo in-progress status changes.
10. **Micro-checks and retention checks:** one question per document section, and a few questions again around Day 30 and Day 60, feeding the content-gap card.
11. **The two AI rows still off:** a payroll & benefits policy document for Ask Pravah to answer from (Welcome & Joining Essentials), and an IT helpdesk integration so access issues raise a real ticket (Workspace & Systems Setup).
12. **Two-way HRMS sync:** today the connector only receives new hires; updates (a changed joining date, a withdrawn offer) and pushing completion back to the HRMS aren't built.
13. **A CEO view:** the CEO sees the cohort's themes through HR today; a read-only login for leadership needs real auth first.

### Why no webcam proctoring

The knowledge checks deliberately don't use webcams, screen recording, keystroke logging or "lockdown" browsers:

- **Privacy and the DPDP Act.** Video of someone's face and home is sensitive personal data. Collecting it needs a clear purpose, consent that's truly free (hard for a new employee) and strict retention — out of proportion for a 2-minute policy check.
- **False positives.** Proctoring flags looking away, a noisy home, a slow connection, assistive technology or a different skin tone in poor light. Each false flag is a new joiner accused of cheating in their first month.
- **Trust.** Onboarding is meant to build trust. Watching people take a quiz says the opposite, and the stakes here are low: the check is unlimited and the goal is understanding, not ranking.

Instead: a reading gate, a short timer, fresh shuffled questions, **neutral** signals that never block, and the strongest check of all — a manager asking about it in the next 1:1.

## Built vs simulated

| Area | Built (real) | Simulated |
|---|---|---|
| Data | Postgres with RLS, Realtime, append-only events, server-only writes | All people and data are fictional |
| Identity | Server-side permission checks on every write and every assistant tool | No login: the role switcher picks who you are |
| Time | Simulated "today" in `app_clock`, time-travel-consistent views, a per-browser time-slider preview computed on the server | The date itself |
| Agents | Rules, proposals, idempotency, guards, approvals, plan changes applied to tasks | Sending: approved reminders and escalations are "Sent · demo, not really sent" and logged; no email, Slack or call goes out |
| AI | LLM wording, tool-calling assistant, grounded document answers, grounded knowledge checks, deterministic fallback | — |
| Exits | Exit records, task closes and restores, exit plan, early-exit numbers, anonymous exit survey, Analyst suggestions | Cancelling IT requests, revoking access, Finance settlement and the messages to buddy and manager: approved follow-ups are logged, nothing is sent |
| Relocation & arrival | Pre-joining answers, curated area guide, Google Maps links, compare, the arrival rule, supportive buddy proposals, thresholded HR patterns; live commute times when `GOOGLE_MAPS_API_KEY` is set | Daily check-in times (in real life the HRMS, e.g. Keka); rents and commute minutes are a curated guide |
| Documents | Letter templates, preview, human approval, frozen text, reference numbers, HMAC verification, `/verify`, PDF in the browser, versioned policy acknowledgements, pre-joining status checklist | Emailing the letter (SIMULATED); the company on the letter is fictional and the PDF says SAMPLE; documents are checked in person, so Pravah stores no files |
| Joiner Circle | Opt-in profiles, buddy matching, intros, flat/PG board with expiry, cohort threads, rules screening, reports, HR moderation, Content gaps from threads | Team chat is a demo choice, not connected: "Open cohort channel" shows an in-app note, and HR's team-chat setting is saved in the browser only |
| Learning | Opening documents, reading gate (scroll to the end + minimum time, words ÷ 200 wpm, at least 20 s), timed knowledge checks graded on the server, integrity signals, 1:1 prompts, confirmations, HR approval | The e-learning content itself: the documents are short fictional summaries |
