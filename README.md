# Pravah Onboard

AI-native 90-day onboarding for the AceVector challenge: three connected dashboards (New Joiner, Hiring Manager, HR) on one live database, plus a small agent team that spots trouble early and **proposes** what to do. **Rules decide the numbers, agents propose, people approve.** All people and data are fictional.

**Live:** https://pravah-onboard.vercel.app · side by side: [/demo](https://pravah-onboard.vercel.app/demo) · no login, pick a person in the header

## For reviewers (5-minute tour)

| | |
|---|---|
| **Try it in 2 minutes** | Open [/demo](https://pravah-onboard.vercel.app/demo) → in Sneha's pane complete "POSH & PII Training" (read the two documents, pass the short check, acknowledge) → the Manager and HR panes update within a second. Then open **Ask Pravah** (bottom right): "What should I complete this week?" |
| **Demo people** | Joiner **Sneha Iyer** (Day 31, falling behind) · Manager **Ananya Sharma** (HR Manager) · HR **Meera Joshi** (People Partner). Other joiners: Aarav, Priya, Rohan, Kabir. Simulated today: 23 Dec 2026 (HR › Time slider moves it) |
| **Progress at the demo date** | Aarav 75 · Priya 45 · Rohan 90 · Sneha 35 · Kabir 60 (as in the brief; `npm run check:progress` verifies it) |
| **Architecture** | Next.js 16 App Router + React 19 + Tailwind v4 · Postgres on Supabase (RLS: browser read-only) + Realtime · every write through a zod-validated server route · pure, unit-tested rules in `src/lib/` · [details](#architecture) |
| **AI layer** | Groq (gpt-oss-120b / 20b, qwen backup) → optional Gemini → deterministic rules. The LLM only explains, summarises, answers and drafts; it never decides a number. Every call is audited (HR › AI Control Room, optional Langfuse) · [details](#rules-vs-llm) |
| **Guardrails** | Every score shows its signals ("Why?"). Agents only propose; messages, escalations and plan changes need a human approval click. Document answers are grounded or "I don't know — ask {owner}". No key or a failed call → the same feature with an "AI offline" badge |
| **Simulated** | Sending: approved reminders, escalations and letters are marked **"Demo — not really sent"**. Also the date, the HRMS check-in times and the documents' content · [full table](#built-vs-simulated) · [known limitations](#known-limitations--next-steps) |
| **Tests** | 527 Vitest tests (`npm test`): rules, health, permissions, agents, assistant grounding, atomic writes / 409s, AI audit, plain-language copy limits. Lint and typecheck run with zero warnings |

### Run locally

```bash
npm install
cp .env.example .env.local   # optional: leave everything empty → in-memory store, AI offline, every feature works
npm run dev                  # http://localhost:3000 (pick a person in the header; /demo for three panes)
npm test                     # 527 tests · npm run lint · npm run typecheck
```

With Supabase: fill the Supabase variables in `.env.local`, then `npm run db:reset` (schema + seed). More in [Setup](#setup).

### Known limitations & next steps

| Limitation | Next step |
|---|---|
| **Demo identity, no real auth.** The person switcher (`?as=`) decides who you are. Every write and every assistant tool is permission-checked on the server, and `/api/state` sends each person only their own rows, but anyone can pick any person. | Supabase Auth (magic link) or company SSO; identity from the session, not the URL. |
| **Without login, role scoping is filtering, not security.** The public (anon) Supabase key can read the demo tables the browser uses for live sync (people, plans, tasks, feedback, proposals, agent messages, activity, documents, pulses). Sensitive tables are server-only: letters, exits and exit surveys, anonymous questions, Joiner Circle, AI logs and usage, knowledge-check attempts, pods, relocation and pre-joining documents. | Real auth + per-role RLS policies (a joiner reads their own rows, a manager their joiners'), and Realtime on those policies. |
| **Health thresholds are assumptions.** Points per signal and the bands (`HEALTH` in `src/lib/health.ts`) are configurable defaults, not fitted to data. | Calibrate on real outcomes (who left early, who struggled at Day 90); review the bands with HR. |
| **Document retrieval is BM25** with a grounding check (`src/lib/docs/search.ts`). Fine for a small policy set; misses paraphrases. | Hybrid search: BM25 + embeddings in pgvector, measured on an eval set of real questions. |
| **Single tenant.** One company, one set of templates and policies. | A tenant id on every table, enforced by RLS. |
| **Nothing is actually sent.** No email, Slack or call; approved items are logged and labelled as demo. | Slack / email delivery behind a flag, with receipts in `events`. |
| **Free-tier AI.** When a model's free limit is used up the app moves down the chain and finally to rules, so wording can be plainer on a busy day. The `anthropic` provider is not wired. | Paid tier or a self-hosted model for production traffic. |
| **Fictional content.** Policy documents are short fictional summaries; the company on letters is fictional and the PDF says SAMPLE. | Load the real handbook and templates. |

The in-memory store (no Supabase variables) is for local runs only; it isn't shared between serverless instances. Daily AI limits (Ask Pravah per person, anonymous questions per network address) are atomic counter rows in the database, so they hold across instances. More in [What I'd do with 2 more days](#what-id-do-with-2-more-days).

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
- **Snapshot pattern:** the client fetches `/api/state` (one consistent snapshot, already filtered to the simulated date) and refetches about 120 ms after any Realtime change. Without Supabase env vars an in-memory store is used and browsers poll every 2 s.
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
| `nudges` | Agent proposals: kind (reminder / escalation / plan_change), signals, draft, proposed changes, status (proposed → sent / approved / dismissed), who decided |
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

## Rules vs LLM

| Decided by rules (`src/lib/`) | Explained or drafted by the LLM |
|---|---|
| Progress = (completed + ½ · in-progress or awaiting verification) / tasks (`rules.ts`) | Assistant answers, using role-scoped tools |
| Overdue = open and past its due date (`rules.ts`) | Follow-up wording (one batched call per agent run) |
| Health 0–100 and its bands, every point itemised (`health.ts`) | HR summary and interventions (Analyst agent) |
| Who gets nudged, when to escalate, when to change a plan (`agentRules.ts`) | |
| Feedback themes and evidence quotes (`agents/insight.ts`) | |
| Which documents answer a question: BM25 + a grounding check (`docs/search.ts`) | Wording of the answer, citing the titles it used |
| What a role may see and do (`permissions.ts`, `assistant/tools.ts`) | Which allowed tool to call for a question |
| Whether a task is done: evidence rule, pass mark, grading, who confirms (`verification.ts`, `quiz.ts`) | Knowledge-check questions, only from the linked approved documents, each with a quote that must appear word for word |

**Guardrails**
- The LLM never decides a number. It only explains, summarises, answers and drafts.
- Every score shows its signals ("Why?"), and the signals add up to 100 − score (tested).
- Agents only propose. Messages, escalations and plan changes need a human approval click. Anything simulated says so in the UI: **“Demo — not really sent”** (or “demo” on a step).
- Document, survey and feedback text is fenced as data, never instructions.
- The assistant answers policy questions only from documents, or says "I don't know — ask {owner}".
- **AI capacity on free tiers (`src/lib/modelChain.ts`, `src/lib/server/llm.ts`).** Every call runs down a fallback chain. Ask Pravah, the anonymous helpdesk and the review pack use `gpt-oss-120b → gpt-oss-20b → qwen/qwen3.8-27b → Gemini → rules`; agent drafts and Analyst wording, content gaps, summaries, triage, attention insights, expectations and knowledge-check questions use `gpt-oss-20b → qwen3.8-27b → Gemini → rules`. Gemini (free tier) joins only when `GEMINI_API_KEY` is set. Each model has its own free-plan limits (100 requests and 200K tokens a day, 10 requests and 8K tokens a minute). The app counts each model's requests and tokens per day (`ai_usage` rows `model:…` / `setup:…`) and remembers what the provider said (`x-ratelimit-*` headers, 429 resets) in `ai_cache`. A model that is used up today or waiting on a 429 reset is **skipped, never retried**; calls to one model are queued (no parallel bursts) and paced under its per-minute limits, and a live call that would wait more than 3 s moves on to the next model. Timeouts and the app's own daily budget go straight to the rules. The answer looks the same whichever model wrote it; the AI log and Langfuse record each attempt's model, and a backup's row says why, e.g. "backup model — gpt-oss-120b: today's requests used up". Validation and masking are the same code for every model (qwen's hidden reasoning is stripped). Ask Pravah keeps prompts small: the last 4 turns, 800 characters each; tool results cut at 3,500 characters; 600 reply tokens.
- **Setup is kept apart by model.** Groq's limits are per organisation and per model, so a second key wouldn't help; instead `scenario:warm`, `quiz:warm` and `chips:warm` use only the setup model (`SETUP_MODEL`, default `qwen/qwen3.8-27b`) and refuse a live model. Their calls are counted as setup and not against the live daily budget, and qwen is a live backup only on a day setup hasn't used it. They stop on their own at `SETUP_DEADLINE` (default 31 Dec 2026 12:00 IST) and refuse to start after it, so the live quotas are fresh on send day.
- **Suggested questions cost nothing live.** `npm run chips:warm` answers each role's suggested questions for the demo people, against the seed data, with the setup model. A personal answer is cached with the tool calls it used and a fingerprint of their results; live, it is served (labelled cached) only while re-running those tools for that person gives the same data. It stays valid after `db:reset` and is never stale. Document answers go to the role-level cache. A fresh live AI answer to a suggested question is cached the same way.
- No key, `LLM_PROVIDER=none`, a timeout or a 429 on both models → the deterministic fallback with an "AI offline" or "Template draft" label. Every feature still works.
- Secrets: only in `.env.local` (git-ignored) and Vercel env vars; `SUPABASE_SERVICE_ROLE_KEY` is imported only by `server-only` modules.

Health is an **early-warning indicator, not a performance judgement**. Every score has a "Why?" breakdown, and the signals always add up to 100 − score (tested). Scores have a floor of 20: past that point, more points only alarm without adding information. When the floor applies, "Why?" shows it as its own "+n" line, so the sum still holds. Tests check that no seeded joiner drops below the floor at any time-slider date from Day −7 to Day 95.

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

## Arrival & relocation support

`src/lib/arrival.ts` (rules + curated guide), `src/lib/agents/arrival.ts`, `src/lib/server/arrival.ts`, `src/lib/server/maps.ts`, `src/components/Arrival.tsx`, migration `015_arrival.sql`.

- **Relocation kit (pre-joining).** The joiner says which city they live in now, whether they'll relocate, and (optionally) a rough commute. Relocating, or joining from outside Delhi NCR → a kit on their page: 6 real areas near the Gurugram office (DLF Cyber City) with typical metro / cab minutes, PG and shared-flat rent ranges and the nearest metro — a curated guide, labelled "Guide — verify before booking"; "Directions to office" and "Open in Google Maps" links (Google Maps URLs, no API key); a side-by-side compare of 2–3 areas; Day-1 directions and the nearest metro. The answers are only seen by the joiner (server-only table, no city in events).
- **Buddy call.** The Journey agent proposes a buddy task "Call <name> before Day 1 about accommodation" (a plan change the manager approves).
- **Ask Pravah** answers "where should I stay near the office?" from the guide (a joining document, `doc_relocation`) and cites it.
- **Live Maps (optional).** With `GOOGLE_MAPS_API_KEY` (server only) the kit shows live commute times (Distance Matrix) and nearest stations (Places), with Google Maps attribution, kept in memory for at most an hour and never stored. Without the key joiners see "Typical figures from HR — live commute times aren't switched on." (the key itself is only mentioned here). Commute figures follow the distance: under 3 km the kit shows walk and auto/cab times, never a metro time; metro times appear only where the metro actually helps (MG Road, Sector 56). Each area's "Directions to office" opens Google Maps in the sensible mode: walking for DLF Phase 3, driving for short-to-medium hops and areas without a useful metro, transit for MG Road and Sector 56.
- **Arrival support (Weeks 1–4).** Daily check-in times are demo data, labelled so in the UI (in real life the HRMS, e.g. Keka) — no GPS, no location tracking. Rule: late (after 09:45) on 3 or more of the last 5 workdays in the first 4 weeks **and** (relocated recently **or** a commute of an hour or more) → the Follow-up agent drafts a supportive buddy check-in for approval, never a warning or a penalty. The manager sees "Arrival help suggested" — never times, no late list, no ranking. HR sees department patterns only, from 3 joiners in weeks 1–4 ("Not enough to show" below that). The joiner sees their own times. It shows in the Control Room as part of Follow-up's run. Nothing here touches tasks, so the brief's progress is unchanged (tested).

### Why pods are cooperative, not competitive

New joiners are already anxious about measuring up; a leaderboard would turn onboarding into a race and punish the people who most need support (often for reasons outside their control — a late laptop, a travelling manager). So pods have **shared** milestones only: a phase counts when *everyone* in the pod has finished it, and the celebration goes to all of them. There are no leaderboards, rankings or individual comparisons anywhere (tested), HR sees pod-level completion only, pods are listed by joining date (never by completion), the app prescribes no social activities, and opting out is private.

## AI cost & limits

| Control | How |
|---|---|
| Rules first | Spam, gibberish, too-short, vague and duplicate checks run before any LLM call; documents answer what they can. Only what's left reaches the model |
| Answer cache | Normalised question + role + document versions → cached answer for 24 h (`ai_cache`). A hit makes no LLM call and shows a "cached" chip. Helpdesk agent decisions, review summaries and document fixes are cached too |
| Model by feature | Ask Pravah, the helpdesk and the review pack start at `LLM_MODEL` (default `openai/gpt-oss-120b`); agent drafts, Analyst wording, content gaps, summaries and the rest start at `LLM_MODEL_SMALL` (default `openai/gpt-oss-20b`); each then falls back down the chain (see "AI capacity on free tiers") |
| Per-user limits | Assistant 20 questions per person per day (server); anonymous 3 per browser per day (client) + 10 per hashed address (server). Both server limits are atomic counter rows in the database (`ai_usage_take`), so they hold across serverless instances. Friendly message, rules answers still work |
| Batching | One call per agent run for all drafts; Helpdesk agent board lines are batched into agent runs |
| Global budget | `AI_DAILY_CALL_LIMIT` (default 600) per real UTC day. When reached, every feature falls back to rules with an **"AI offline — daily limit"** badge |
| Visibility | HR › AI Control Room (`/hr/ai`) › "AI usage": calls today vs limit, cache hit rate, tokens in / out, fallbacks, and a per-feature table (assistant, anonymous answers, Helpdesk agent, agents, knowledge checks, review pack, document fixes, 2-minute summaries, expectation check, attention insights) |

`npm run quiz:warm` is a setup script (knowledge-check questions, 2-minute summaries and attention insights) and isn't counted against the budget. `npm run scenario:warm` is counted (and audited), so its calls show in the AI Control Room.

## AI Control Room (HR)

HR › **AI Control Room** (`/hr/ai`) shows the AI layer's internals. It's a top-nav item for HR (after HR; in the section chips on phones) with one status dot — teal and pulsing while an agent run is in progress, red when urgent items wait, the state also in the link's accessible name — and the HR overview opens with a small **AI core** card (the static SVG core, so `/hr` loads no three.js): one plain line ("AI ready · last check 2 h ago · 7 urgent waiting" — AI usage numbers stay in the Control Room), and "Open AI Control Room" / "Run agents now". The HR page has five tabs — Overview · People · Feedback · AI · Tools (`?tab=people`, so a reload or a link keeps the tab; `src/lib/hrTabs.ts`). Only Overview loads with the page; each other tab's code and sections load when it's opened. The "On this page" rail lists every tab's sections under the tab's name: a click on one in another tab switches the tab, then scrolls. Old `/hr#section` links open the right tab. Every number is real: it comes from the agent runs (`agent_messages`), the approval queue (`nudges`) or the AI log (`ai_calls`), aggregated in one pure, tested module (`src/lib/controlRoom.ts`). With no data, the page says "No runs yet — press Run agents now" and never shows placeholder numbers.

- **The core.** A 3D blob (three.js, `src/components/controlRoom/CoreBlob.tsx`) stands for the Coordinator. It reacts only to real state: a slow drift when idle, a pulse only while a run is really in progress (our own request is in flight, or the latest run has no end yet), and a red ring around it that pulses gently while urgent items wait for a person. Mono numerals, hairlines; red only for the urgent ring, the urgent connector and urgent text.
- **Follows the theme.** Light: a neo-brutal cream card like the rest of the app (ink border, offset ink shadow, faint dot grid, ink lines, cream cards with ink borders) and the original organic core — a flowing, displaced surface with a wire shell and a dot sphere — in teal. Dark: the same core as a light wireframe on the black panel. Colours come only from theme variables (`--cr-*` in `globals.css`); red is only for urgent things (below).
- **The AI team lives inside the core.** Closed (the default), only the core is shown, with one readout under it: "7 urgent waiting · last run 44 s ago · Click the core to open the AI team". The core is a real button ("Open the AI team (6 agents)", `aria-expanded`). Clicking it (or Enter / Space) opens the team in one ~1.4 s timeline: the core squashes and ripples, six droplets leave it on curves (60 ms apart) while their lines draw behind them, each droplet grows into its card, the numbers count up from 00 to the real value, and the core settles smaller. Clicking the core again, "Close" or Esc plays it backwards and the core ripples once as the team comes back. One animation library (Motion) drives a single progress value; where everything is at each moment is pure, tested code (`src/lib/teamLayout.ts`). Open / closed is remembered for the session; `?team=open` opens straight into the open team (for demos). "Run agents now" works either way, and the core pulses while a run is in progress.
- **Six cards, three on each side of the core:** Coordinator, Risk, Journey (left), Follow-up, Analyst, Helpdesk (right). Each card shows an icon, the name and a status light (teal = ran, grey = on demand / not run, red = has urgent items; the status is also written on the card); a big monospace number ("12", "01", "10") with a short label; a one-line breakdown ("1 plan change · 1 1:1", "5 urgent · 5 can wait"); and a "RAN · 3 MIN AGO" line. The Coordinator's number is the approval queue (no double counting: the agents own the suggestions).
- **Lines.** Every card has a line from the core's edge to a round port on the card (tested for every card at 1024–1920 px). While a run is really in progress, small dots travel core → agent, and back once that agent has reported; idle lines are still. Lines are ink (light) / light grey (dark), never red.
- **Header strip:** status, then "AI calls today" and "Median" (the same numbers as the panel below), last run and the Run button; it wraps on narrow screens, nothing is clipped at 1280 / 1440 / 1920 px.
- **The counts add up.** Every suggestion in the approval queue belongs to Journey (plan changes and 1:1 notes) or Follow-up (reminders and escalations), so the two nodes' waiting counts sum to the queue total and to the "N to approve" badge (tested).
- **What each agent did, in the panel.** Hover or keyboard focus on a card lifts it, highlights its line and dims the others — one at a time (`src/lib/client/popoverGroup.ts`: 150 ms before it switches, 200 ms grace to move into the explanation). The explanation is in a fixed strip at the bottom of the panel (no floating popovers, so nothing is clipped): what the agent does, its last run (what it looked at, found and added, from the real run steps), AI or rules with the number of AI calls, and an "Open …" button to the same place as the card. Hovering the core shows the Coordinator. With nothing highlighted the strip says "Hover an agent to see what it did". Each card is a real link described by its explanation, so screen readers hear it. On a phone, tapping a card shows its explanation under it (tapping another switches, tapping outside clears) and the button navigates.
- **Panels:** *Last run* (the plain-language steps from the agent panel, when it ran, and whether it used the AI, a rules fallback or rules only); *Waiting for a person* (urgent / can wait, link to the queue); *AI calls today* (model calls, median latency, fallbacks, rejected replies, cache hits, and a 24-hour calls-per-hour sparkline); *Guardrails* (what the AI can't do, each with a link to the file that enforces it).
- **Every AI call** (collapsed): the full audit described below.
- **Performance.** three.js is loaded only on `/hr/ai`, in the browser (`next/dynamic` with `ssr: false` in `ControlCore.tsx`). /manager, /hr and /joiner load no three.js (checked in the browser: only `/hr/ai` fetches the chunk). Rendering stops while the tab is hidden or the core is off-screen. The panel is the same height open and closed (desktop and phone), so opening never moves the page (CLS 0).
- **Accessibility.** With `prefers-reduced-motion` (or no WebGL), a static SVG drawing of the core replaces the 3D blob, and three.js isn't loaded at all; there are no droplets, no count-up and no ripple — the team simply fades in and out in place. Closed, the team is `inert`. Red is only for the core's urgent ring, a card's status light and the "N urgent waiting" text. Lighthouse accessibility 100 in light and dark, open and closed.
- **Phone (390 px):** closed, the core and its readout; open, the core shrinks to a small header and the six cards become a list, with the tapped card's explanation under it. No horizontal scroll.
- **HR page weight.** The recharts drawing (`rechartsParts.tsx`), the Supabase realtime client and the Ask Pravah drawer load after the first paint (fixed-size boxes, so nothing moves); Overview shows what's on screen first and mounts the sections further down a frame later; joiner summaries (health) are computed once per snapshot; unchanged polls don't re-render; data updates render as a React transition.
- **Loading speed.** Each dashboard's HTML starts its own data request (`src/lib/client/statePrefetch.ts`, `<StatePrefetch />`), so `/api/state` downloads in parallel with the page's code instead of after it; the AI Control Room does the same for its audit log and scenario bank. The landing page, `/verify` and `/demo` load the shared data only when the browser is idle and open no live connection. `/hr/ai`'s HR check answers the seed's HR people without a database round trip (`src/lib/server/hrAccess.ts`). Charts, the live connection, the 3D core and the Ask Pravah drawer load in idle time (prefetched on hover/focus too); placeholders are skeletons in the final layout, so nothing jumps. The demo-scale data is built once per date and warmed while HR is idle. Read-only POSTs (Joiner Circle, letters list) don't trigger a refetch. `/api/state` sends a `Server-Timing: db;dur=…` header.
- **Load test** (local production build, in-memory store, `LLM_PROVIDER=none`; read-heavy browsing with ~10 % task-status writes): 25 and 50 concurrent users for 90 s each, p95 ≤ 41 ms, 0 errors (409s only for conflicting writes, as designed). Live data was never used.
- **No layout jump while loading.** The loading state is the page itself: the same "On this page" column and full-width main column, the same header, and the Control Room panel in its final size (both layouts, chosen by CSS, with a static core and "Loading…" in place of the numbers). The app header keeps space for the badge, date and person switcher, and the "since your last visit" line keeps its space too. Lighthouse CLS: 0.000 on `/hr/ai` (mobile and desktop); under 0.02 on /hr, /manager and /joiner.

### AI audit & observability (the "Every AI call" log)

- **One place logs everything.** Every LLM call goes through the tracked provider (`trackLlm` in `src/lib/server/ai.ts`), every cache read through `cacheGet`. Both hand a row to `src/lib/server/audit.ts`, the only module that writes `ai_calls`. Features don't log anything themselves. At a validation check they `throw llmReject(res, reason)` in place of `throw new Error(reason)`, which marks that call's row as `validated_reject` (`src/lib/llmReject.ts`, a plain module so shared code can use it).
- **What is recorded:** feature (`assistant`, `helpdesk`, `agent_run`, `agent_draft`, `quiz_gen`, `summary`, `insight`, `attention`, `expectations`, `content_gaps`, `review_pack`), model, prompt version (`PROMPT_VERSION` in `src/lib/aiAudit.ts`, bumped when a prompt changes), latency, tokens in/out, cache hit, outcome (`ok` · `validated_reject` · `fallback` · `error`), reject and fallback reasons (timeout, rate limit, daily limit, provider error), `run_id` for agent work, and `actor_role`.
- **Never slows a request.** Rows are queued in memory and written with Next's `after()`, once the response has gone (on Vercel, `after()` keeps the function alive until the write finishes, so rows aren't dropped). Errors are swallowed (a failed audit write never fails the feature). Scripts and tests flush with `flushAiAudit()`.
- **Privacy.**
  - `actor_role` is joiner / manager / HR / system; the table has no person id column. The caller's id is kept in memory only, long enough to look up their role. Buddies use the manager page and are logged as manager.
  - Helpdesk (anonymous questions) rows are always `joiner` with no id, even in memory, and keep only the first 120 characters of the question. Agent work is always `system`.
  - Previews are at most 300 characters, with emails, phone numbers and PAN / Aadhaar-like numbers replaced by `[masked]` (`maskPii`). Full prompts are never stored.
- **Not logged:** when no LLM key is set (or `LLM_PROVIDER=none`), no call is attempted, so there's nothing to log. The "AI offline" badge says so instead.
- **The page.**
  - Today's tiles (real UTC day): calls vs the budget, cache hit %, validation rejects, fallbacks by reason, p50 / p95 latency.
  - The AI usage card, moved here from the HR page.
  - The recent calls (newest 500), filterable by feature, outcome, role and cache. Tap a row for the masked previews.
  - An **agent run trace**: one run's board lines and its LLM calls (drafts, Analyst summary), in order, with offsets from the start of the run.
- **HR only.** Anyone else opening `/hr/ai?as=<id>` gets HTTP 403 and a "Not allowed — HR only" page with a link back to their own dashboard (`src/proxy.ts` checks the role and rewrites to `/hr/ai/not-allowed` with status 403; no experimental flags). The page itself checks too, and `GET /api/ai-audit` checks the role again. As everywhere in the demo, identity comes from the `?as=` switcher, not a login.
- **Langfuse (optional, OpenTelemetry).** Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` (server env, e.g. in Vercel) to also send every AI call to Langfuse. It uses the current OpenTelemetry-based Langfuse JS SDK (v6: `@langfuse/tracing` + `@langfuse/otel`, `src/lib/server/tracing.ts`); the legacy `langfuse` package — whose `/api/public/ingestion` endpoint Langfuse Cloud removed for traces on 16 Nov 2026 (it answered 410) — is gone. Spans go to `<host>/api/public/otel/v1/traces` through a private tracer provider (nothing else in the app is traced). `LANGFUSE_HOST` picks the region (`LANGFUSE_BASE_URL` or the old `LANGFUSE_BASEURL` also work); default `https://cloud.langfuse.com`. Traces use the AI Control Room's names (`src/lib/langfuseTrace.ts`): each agent run is one **Coordinator** trace (root observation) with an agent observation per agent (Risk, Journey, Follow-up, Analyst, Helpdesk), and each agent's AI call is a generation inside its agent; Helpdesk and Ask Pravah answers (and other features) are their own traces. Input and output sit on the observations (trace-level input/output is deprecated in Langfuse v4+); trace name, tags (`setup` for setup calls) and metadata are set on the root. Every call carries model, latency, tokens, cache hit, fallback and the validation result as metadata. What is sent is built only from the stored `ai_calls` rows and board lines, so it has exactly the same masking — emails, phone numbers and ID numbers masked, helpdesk questions anonymised, a role and never a person id — and the span processor masks once more (tested in `src/lib/langfuse.test.ts`). Sending happens in the audit flush inside Next's `after()` (kept alive with `waitUntil` on Vercel) and ends with the span processor's `forceFlush()`. **Status is honest:** "Tracing: Langfuse on" only when the last export succeeded; "Tracing: error" with the masked reason when it failed (no keys, no auth header); the result is stored (`ai_cache`, `status:langfuse`) so every serverless instance shows the same. HR has a **Send test trace** button in the Control Room that sends one fixed span (no person, no data) and reports ok or the error. Without the keys nothing is sent; the keys are never logged.

## Live sync and time travel

- **Live sync:** a change made in one pane shows in the others within about a second. Changes made by someone else appear as a toast in the bottom-left (at most 2, gone after 3 s).
- **Time slider** (HR): moves the simulated date for everyone, and the agents run 1.5 s after it stops.
- **Time-travel consistency** (`src/lib/timeline.ts`): every write is stamped with the simulated date. When the date moves back, everything stamped later is treated as not having happened yet:
  - feedback and surveys, task completions
  - plan changes: added tasks disappear and moved tasks return to their old dates
  - agent proposals and runs, and activity events

  Sneha's Day-30 survey doesn't exist at Day 8, so no plan change can be based on it (tested).

## Ask HR anything, anonymously

A joiner can ask HR a question with no name attached — from a card on their dashboard or the "Ask anonymously" tab in the Ask Pravah drawer. Rules in `src/lib/anon.ts`, server in `src/lib/server/anon.ts`.

- **Nothing identifying is stored.** The browser sends only `{ question, department }` — a plain `fetch` without the tab id other writes carry, with `referrerPolicy: "no-referrer"` (the page URL holds `?as=`, which a default Referer header would send) and no credentials; the zod schema drops any other key. The row holds the text, the simulated **day** (no time of day), the department **only if 3+ joiners share it** (otherwise null), a status and HR's reply. Asking writes no event. **What the app can't promise:** like every HTTP request, the question reaches the server with the network address. The app reads it only for the spam throttle below (HMAC'd with a daily salt; the address is never stored), but Vercel's platform request logs record the address, time and path of every request, this one included, outside the app's control. A production version would issue an anonymous token at the edge and keep addresses out of logs.
- **AI-first triage** (`src/lib/triage.ts`, `src/lib/server/anon.ts`). Every question goes through the same pipeline; rules run first and only what's left reaches the model:

  ```
  question
    ├─ harassment / POSH / abuse / self-harm words ──► ic_route: Internal Committee message, never stored (as before)
    ├─ under 3 words, gibberish, or vague ───────────► needs_detail: "Could you add a little more detail?" (text kept in the box)
    ├─ spam links / ads, abusive words ──────────────► spam_or_abuse: stored as Held, never public
    ├─ same as an earlier question (TF-IDF ≥ 0.5) ───► duplicate: merged, "Me too" +1, the asker gets that question's answer
    ├─ approved documents cover it (BM25 + grounding) ► answered_by_docs: private answer with citations, no HR involvement
    └─ the rest ─► one small-model call (cached; rules fallback) ─► answered_by_docs or needs_hr
                                                                   needs_hr reasons: not covered by any document ·
                                                                   ambiguous · depends on personal situation · personal or sensitive
  ```
- **HR approves, AI drafts.** HR › "Anonymous questions" has four tabs: **Needs HR** (sorted by Me-too count, each with the AI's reason and a drafted reply to approve, edit or replace), **Held**, **Answered** and **Hidden**. Actions: *Approve & publish*, *Hide*, *Mark as spam*. A draft with an `[add …]` placeholder can't be published. **Nothing enters the public "Answered questions" FAQ without an HR approval click** — answers from documents are private to the asker.
- **Live HR queue.** The queue updates through a Supabase Realtime **broadcast** on the `anon-questions` channel, sent by a statement-level trigger on `anon_questions` (`anon_questions_ping`). The message is only `{op}` — no row, no text, no identity — and the HR view refetches through the server. (Making the table itself readable to the browser would expose pending and held text to anyone with the publishable key.) Asking still writes no event row. In memory mode it polls every 5 s.
- **Spam and quality guards, still anonymous.** 3 questions per day per browser (a `localStorage` counter, wrapped in try/catch) plus a server throttle of 10 per day: an atomic counter row in `ai_usage` (`ai_usage_take`, migration `018_limits.sql`), so it holds across serverless instances. The row key is an HMAC of the address with a salt that changes every day and is derived from a server-only secret that never goes into the database, so the table holds no address. *In production* this would be a daily-rotating salted token issued at the edge, so even the throttle never sees an address.
- **Question insights.** HR › "Question insights": topic counts for **all** questions — including those the documents answered — top recurring questions and document gaps. HR › "Content gaps" combines recurring questions with knowledge-check misses.
- **Agent board.** Helpdesk agent decisions appear in plain English on the next agent run ("Helpdesk: answered from Leave policy summary", "Helpdesk: sent to HR — depends on personal situation"), batched, so there are no per-question timestamps.
- **Safety.** A question mentioning harassment, POSH, abuse, threats or self-harm is **never stored, queued or shown in the FAQ**. The person sees a respectful message with the Internal Committee route (ic@acevector.example), Meera Joshi, the ethics line and emergency / Tele-MANAS support.

## Evidence-based completion

A tick isn't proof. Each activity has an evidence rule (`template_activities.verify`, copied onto the task); `src/lib/verification.ts` decides what a status click actually does, and the server enforces it.

| Rule | Activities | How it's completed |
|---|---|---|
| `quiz` | Learning and policy reading (support directory, learning paths, HRMS & ATS, product training) | The joiner opens the linked documents (the task moves to In progress on its own), then passes a knowledge check: **70 %** |
| `quiz_ack` | POSH & PII, business orientation, data-confidentiality sign-off, labour-law basics | As above, **80 %** plus an acknowledgement checkbox |
| `confirm` | Buddy lunch, KRA, skip-level, manager & buddy calls (and Journey-agent check-ins) | Joiner marks it done → **awaiting verification** → the owner (buddy or manager) confirms or says "Not yet" |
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

## Agent team

A Coordinator plus four agents. Each is a small TypeScript module with its own rules (`src/lib/agents/`, `src/lib/agentRules.ts`). They talk **only through `agent_messages`** and their only output is a **proposal** in `nudges`. No agent writes tasks or feedback; plans change only when a person approves.

```mermaid
flowchart LR
  T["Triggers: Run agents now, time slider (1.5 s debounce), survey submitted, new joiner added, plan change approved"]
  C["Coordinator"]
  R["Risk agent"]
  J["Journey agent"]
  N["Follow-up agent"]
  I["Analyst agent"]
  Q[("nudges table: approval queue")]
  H{"Person: manager or HR"}
  S["Sent · demo, not really sent"]
  P["Tasks updated, origin agent_plan_change"]
  T --> C
  C -->|"recompute health"| R
  C -->|"adaptive journey check"| J
  C -->|"late work, owners, tone"| N
  C -->|"themes and evidence"| I
  R -->|"agent_messages"| C
  J -->|"agent_messages"| C
  N -->|"agent_messages"| C
  I -->|"agent_messages"| C
  C -->|"proposed"| Q
  Q -->|"approve, edit or dismiss"| H
  H -->|"reminder or escalation"| S
  H -->|"plan change"| P
  P -->|"small run for that joiner"| C
```

| Agent | Reads | Proposes / reports |
|---|---|---|
| Coordinator (`agents/coordinator.ts`, `server/agents.ts`) | everything in scope | Run id, guards, board lines, upserts proposals, logs the run |
| Risk (`agents/risk.ts`) | tasks, feedback | Health via `health.ts`; band changes since the last run ("Aarav moved from Watch to On track") |
| Journey (`agents/journey.ts`) | templates, tasks, surveys | Template match; plan changes for the adaptive journey |
| Follow-up (`agents/nudge.ts`) | tasks, people, feedback | Reminders to the right owner and tone; escalations to HR |
| Analyst (`agents/insight.ts`) | feedback, surveys | Themes with evidence quotes (who, which survey); LLM summary and interventions for HR |

The Helpdesk agent (`src/lib/triage.ts`, `server/anon.ts`) sorts anonymous questions; its decisions reach the board on the next run. Display names only: internal ids, file names and database values keep the original names (`nudge`, `insight`, `triage`).

### Rules (`src/lib/agentRules.ts`)

| Rule | Proposal | To |
|---|---|---|
| Task overdue | Reminder, grouped per recipient (most late first) | Task owner: joiner, manager, buddy, HR or IT |
| Mandatory/compliance item overdue **> 3 days** | Escalation, never sent automatically | HR (Meera Joshi) |
| No manager note after Day 21 | Reminder | Manager |
| Milestone within 7 days, not started or prep still open | Reminder (e.g. Rohan's 90-Day Milestone Check) | Manager |
| 1–3 days before Day 1, Pre-Joining Readiness / Welcome Email / Manager Brief open | Pre-joining reminder | IT / HR / manager |
| Day-30 survey **≤ 2**, or a mandatory item overdue **> 7 days** | Plan change: add "Buddy check-in (30 min)" this week (owner: the buddy) and move Functional Business Overview to after POSH & PII | The joiner; approved by their manager or HR |

Tone follows the recipient: friendly for the joiner, direct for a manager or buddy, formal for HR and IT.

### Guards

- **Least privilege:** agents only create proposals. A test checks the agent code never writes tasks or feedback and never sets `sent`.
- **Idempotency:** one open proposal per joiner + task + reason (a unique index in Postgres as well). Re-runs refresh the existing proposal's signals; a human edit is never overwritten. A proposal a person decided isn't re-proposed for 7 simulated days.
- **Stale proposals** (the work got done) are closed by the Coordinator with a reason.
- **Max 20 `agent_messages` per run.** Lines are ordered worst health first, so if the cap bites, the joiners who need help most are still shown, followed by "Message limit reached".
- **Every run is logged** to `events`: trigger, duration, proposals created/updated/closed, messages, and whether the LLM was used.
- **LLM drafts only:** one batched call per run (up to 12 drafts, most important first), JSON validated with zod. Proposals are written first with template text, so the queue fills at once, and the LLM wording replaces it when it arrives. On a failure, timeout or 429 the template stays ("Template draft").
- **Analyst agent:** at most one LLM call per run, and none when the feedback hasn't changed since the last run.
- **Prompt injection:** document, survey and feedback text is sent inside `<data>…</data>`, and the prompt says to treat it as data, never as instructions (tested).

### Approval flow

Written for managers and HR who don't care how agents work (wording and grouping: `src/lib/agents/plain.ts`, pure and tested).

- **"What your AI team found"** (HR and manager, live via Supabase Realtime): one line per joiner who needs attention, most urgent first ("Sneha needs help · 3 suggestions", "Priya is slightly behind · 1 suggestion"), then everyone on track in one line ("Rohan, Aarav and Kabir are on track ✓"). A small flat "AI status" orb shows idle / working… / done 2 min ago, next to "Run agents now". The step log is a collapsed **"How the agents got here"**: plain sentences built from the run's own messages ("Looked at 5 joiners → Sneha's health is 20 (needs help) → … — suggested a buddy check-in"). HR gets "See this run in the AI Control Room →" (`/hr/ai`). Managers see only their own joiners, and every count is scoped to them.
- **First-time explainer** "How your AI team works" (agents look → they suggest → you decide), shown once per role in this browser and reopened from the "?" in the panel header.
- **Approval queue:** managers see their joiners' proposals, HR sees all, full width below "What your AI team found". The header says "3 urgent · 9 can wait" (urgent = escalation, pre-joining, or a joiner who needs help). Joiners are collapsed groups, urgent first ("Sneha Iyer · Needs support · 7 suggestions (7 urgent)"); the board's "See them" opens the group. Each suggestion is **one row**: a type icon, one plain sentence built from its facts ("Escalate Sneha's 5 overdue required trainings to HR (Meera)", "Remind Ananya: Manager & Buddy Calls for Sneha is 33 days late (+3 more)"; `plainTitle` in `src/lib/agents/plain.ts`), who it goes to, an urgency dot, a sparkle icon when the AI wrote the message ("Written by AI — please check"), and the main button ("Send reminder", "Send to Meera", "Add to plan", "Book 1:1"). Enter or a click opens the row: **"If you approve:"**, a 2-line preview of the message ("Show full message"), "Why?" (signal bars, before → after dates), Edit and Not now. "Approve all N reminders for Sneha" approves plain reminders only (never escalations, plan changes or 1:1s), each still its own write with its own conflict check, under one 10-second "Undo all". "Demo — nothing is really sent" is said once, at the top.
  - Buttons say the action: "Send email to Meera", "Add to Sneha's plan", "Change Sneha's plan", "Book 1:1"; plus Edit and "Not now" (optional reason).
  - **10-second Undo.** After approve, a toast with Undo appears. The write (`POST /api/nudges/:id`, same atomic route, same 409 on a conflict) happens only when the window ends; Undo writes nothing (`src/lib/client/deferred.ts`). The card itself says "Approving in 8s… Undo", so it's clear it hasn't gone through yet. Closing, reloading or leaving the page (or hiding the tab) inside the window commits any pending approval at once, with the same request sent as `keepalive` so the browser finishes it after the page is gone. A pending approval is never lost, and a conflict still gets the 409.
  - Approve → status `sent`, shown as "Sent · demo, not really sent" (nothing leaves the app), `decided_by` = the approver, and an event is logged. A plan change instead updates the tasks (`origin = agent_plan_change`), which shows an **"Adapted by Journey agent"** tag with the reason on hover.
- The header shows a badge with the number of proposals waiting.

## Assistant ("Ask Pravah")

- **Tools** (`src/lib/assistant/tools.ts`) are typed with zod and scoped by role:
  - joiner: `get_my_tasks`, `get_my_journey`, `get_overdue(mine)`, `search_docs`
  - manager: their own joiners only, plus `get_team_status` and `get_health`
  - HR: everything, including `get_bottlenecks` and organisation-wide overdue work

  `runTool` checks the role on every call. The model is only offered its role's tools, and even if it asks for another, the server refuses (tested). Tools return numbers from the rules; the model only words the answer.
- **Grounded answers** (`src/lib/docs/search.ts`): BM25 over one-line passages, and every passage keeps its document title and owner. A question counts as answerable only if:
  1. each topic word appears somewhere in the documents, and
  2. one passage covers at least 75% of the question.

  Otherwise the reply is exactly "I don't know — ask {owner}". The server enforces this even if the model writes its own answer, and cites only the documents the answer names.
- **Guardrails** (`src/lib/assistant/run.ts`):
  - An answer that didn't check any data is replaced by the standard (rules) answer.
  - At most 4 tool rounds.
  - The assistant is read-only: it never sends messages, approves anything or changes plans.
- **Provider** (`src/lib/server/llm.ts`):
  - `LLM_PROVIDER=groq|gemini|anthropic|none`, with a 15 s timeout and one retry (it waits for a short `retry-after` on rate limits).
  - The model comes from `LLM_MODEL`; if it's unset, Groq defaults to `openai/gpt-oss-120b`. Groq has retired `llama-3.3-70b-versatile`, which the brief names.
  - The `anthropic` adapter isn't wired yet; choosing it reports "AI offline".
- **AI offline**: no key, `none`, a timeout or any error gives the same answer from the rules (`src/lib/assistant/offline.ts`), with an "AI offline" badge and the reason on hover. The three required questions are tested on this path:
  - joiner: "What should I complete this week?"
  - manager: "Who needs attention?"
  - HR: "Where are the onboarding bottlenecks?"

## Design system

"Soft neo-brutalism": warm off-white surfaces, ink borders with hard offset shadows, one teal accent, and muted status colours used only for status. Light is the default; dark mode keeps the same structure.

- Tokens and component classes (`.card`, `.btn`, `.btn-primary`, `.chip`, `.input`, `.expand`, `.tip-content`, `.pop-content`) live in `src/app/globals.css`. Fonts, loaded with `next/font` in `src/app/layout.tsx`: Bricolage Grotesque 800 for page titles (−0.02em, 56px on the landing hero, 40px on dashboards), Space Grotesk for section titles, Inter for body text (16px, line-height 1.55), JetBrains Mono for numbers. Secondary text is at least 7:1 against the cream background (8.7:1 for `--fg-2`); Lighthouse accessibility on the landing page is 100.
- Emphasis: `.hl`, a flat teal block behind one or two key words of a page title (a background on a span, so screen readers just read the words). Used on page titles only.
- Motion is restrained: interactive cards lift 2px on hover and press on click (`.card-link`, same feel as the buttons); sections below the fold fade and slide in once on first scroll (`src/components/Reveal.tsx`); nothing loops; everything is static with `prefers-reduced-motion`.
- "On this page" menu (`src/components/PageNav.tsx`, `src/lib/scrollspy.ts`). Scroll-spy picks the section in the reading zone near the top (first section at the very top, last at the very bottom), updated from an IntersectionObserver and scroll. From 1280px it's a sticky left rail with one sliding ink-bordered pill, a reading-progress line, short labels (full name in the tooltip). Sections can pass an optional `count` badge, used only where the number matches a stat card on the same page (none do today). Below 1280px it's a sticky chip row: momentum scrolling with snap, no scrollbar, edge fades where there are more chips, 44px touch targets, pressed state on pointer-down, the active chip kept centred, and on phones it hides on scroll down and returns on scroll up. Clicking an item smooth-scrolls to the section below the sticky bars (`scroll-margin-top`), moves focus to its heading and pushes the hash, so back / forward work. Checked in Playwright at 1280 and 1920, and at 390 and 412 with touch emulation.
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
| `npm run db:reset` | Regenerates the seed, then drops, recreates and seeds every table except `quiz_cache` (cached questions belong to a document version and stay valid) |
| `npm run db:migrate` | Applies `supabase/migrations/*.sql` to an existing database without touching data |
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

### Deploy (Vercel)

Import the GitHub repo in Vercel (framework: Next.js, default build command) and add the env vars above, except `DATABASE_URL`. The app reads no local files at runtime. Agent routes use `maxDuration = 60` and `after()` for follow-up runs. Use Supabase in production: the in-memory fallback isn't shared between serverless instances.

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
- **To show it:** HR › Time slider › follow Sneha › Day 31 → agent board → queue.
- **To make POSH stricter:** lower `ESCALATION_DAYS`, or add `posh` to a rule in `nudgeCandidates`. Tests: `src/lib/agents/agents.test.ts`, `src/lib/health.test.ts`.

### b) Respond to negative Day-30 feedback
1. HR › Time slider › follow **Aarav** › Day 31: his survey window opens.
2. Switch the Joiner pane to Aarav › Feedback & surveys › Day-30 survey, rate 2 and add a comment.
3. Submitting the survey starts a small agent run for Aarav: the Risk agent reports him, and the Journey agent proposes a buddy check-in with Karan.
4. Manager pane (Rahul) › Approval queue › **Add to Aarav's plan** (wait 10 s, or the Undo toast cancels it). The task appears in Aarav's journey with "Adapted by Journey agent".
- **The threshold:** `AGENT_RULES.ADAPT_SURVEY_MAX` (2). Test: `timeline.test.ts › playbook (b)`.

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
| Day-30 / Day-90 surveys | ✅ | "Feedback & surveys": cards that are locked, open or done; opens on Day 31 / 91 (`rules.ts › surveyOpen`) |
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
| Realtime sync across dashboards (~1 s) and "Live" pulse | ✅ | `src/lib/client/data.tsx`. A change from someone else shows as a toast in the bottom-left (fades after 3 s, at most 2 stacked), so the header never changes width. `/demo` shows Joiner, Manager and HR side by side; each pane can be expanded or collapsed. |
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
| Agentic onboarding | ✅ | Coordinator + Journey, Follow-up, Risk, Analyst (`src/lib/agents/`); agent board and approval queue on the HR and manager dashboards (`Agents.tsx`) |
| Deterministic fallback and "AI offline" badge | ✅ | `src/lib/assistant/offline.ts`; badge in the assistant header and on each fallback answer |

### Innovation
| Brief item | Status | Where |
|---|---|---|
| Time slider, Day −7 … Day 95 | ✅ | HR › "Time slider" (`TimeSlider.tsx`, `POST /api/clock`); the agents run 1.5 s after it stops |
| Dynamic personalised onboarding (adaptive journey) | ✅ | Journey agent proposes a buddy check-in and moves Functional Business Overview after POSH when the Day-30 survey ≤ 2 or a mandatory item is > 7 days late; approval updates the plan live in every pane |
| Pre-joining readiness check | ✅ | `agentRules.ts › prejoinCandidates`; demo: add a joiner 3 days ahead → reminders to IT, manager and HR |
| Product journey template | ✅ | `src/data/plan.ts › tpl_product` (department Product or designation contains "Product Manager") |
| Agent team + agent board | ✅ | See "Agent team" above |

### Deliverables
| Brief item | Status | Where |
|---|---|---|
| GitHub repo | ✅ | `AnupamMI/pravah-onboard` |
| Tests (40+) | ✅ 527 | `src/**/*.test.ts`: rules, health and its "Why?" sum, permissions, document search and grounding, assistant tools, agents (idempotent runs, guards, approvals, plan changes), time travel, joiners, verification and knowledge checks, review pack, pulse, `.ics`, anonymity and triage, caching and AI budgets, model fallback chain, atomic writes and 409s, AI audit and PII masking, AI Control Room, seed progress as the dashboards compute it, plain-language copy limits |
| Vercel deploy | ✅ | Live at https://pravah-onboard.vercel.app (auto-deploys from `main`) |

## What I'd do with 2 more days

1. **Real login** (Supabase Auth with magic links) and RLS policies per role, so the server checks become database checks too.
2. **Real delivery** of approved nudges (Slack webhook / email) behind a feature flag, with delivery receipts in `events`.
3. **Anonymous token at the edge:** a daily-rotating salted token issued by middleware, so the anonymous throttle never sees a network address at all.
4. **Evaluation set** for the LLM parts: recorded assistant questions, Helpdesk agent examples and review packs, checked in CI for grounding, routing accuracy and tone.
5. **Template editor** in HR with versioning, so a running joiner's plan isn't changed by a template edit.
6. **Weekly manager digest:** one email-style page each Monday per manager — each joiner's pulse trend, expectation check, what's late, and the 1:1 prompts — so nothing depends on opening the dashboard.
7. **Calendar integration** (real invites instead of an `.ics` download).
8. **History table for task changes** so time travel can also undo in-progress status changes.
9. **Micro-checks and retention checks:** one question per document section, and a few questions again around Day 30 and Day 60, feeding the content-gap card.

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
| Time | Simulated "today" in `app_clock`, time-travel-consistent views | The date itself (time slider) |
| Agents | Rules, proposals, idempotency, guards, approvals, plan changes applied to tasks | Sending: approved reminders and escalations are "Sent · demo, not really sent" and logged; no email, Slack or call goes out |
| AI | LLM wording, tool-calling assistant, grounded document answers, grounded knowledge checks, deterministic fallback | — |
| Exits | Exit records, task closes and restores, exit plan, early-exit numbers, anonymous exit survey, Analyst suggestions | Cancelling IT requests, revoking access, Finance settlement and the messages to buddy and manager: approved follow-ups are logged, nothing is sent |
| Relocation & arrival | Pre-joining answers, curated area guide, Google Maps links, compare, the arrival rule, supportive buddy proposals, thresholded HR patterns; live commute times when `GOOGLE_MAPS_API_KEY` is set | Daily check-in times (in real life the HRMS, e.g. Keka); rents and commute minutes are a curated guide |
| Documents | Letter templates, preview, human approval, frozen text, reference numbers, HMAC verification, `/verify`, PDF in the browser, versioned policy acknowledgements, pre-joining status checklist | Emailing the letter (SIMULATED); the company on the letter is fictional and the PDF says SAMPLE; documents are checked in person, so Pravah stores no files |
| Joiner Circle | Opt-in profiles, buddy matching, intros, flat/PG board with expiry, cohort threads, rules screening, reports, HR moderation, Content gaps from threads | Team chat is a demo choice, not connected: "Open cohort channel" shows an in-app note, and HR's team-chat setting is saved in the browser only |
| Learning | Opening documents, reading gate (scroll to the end + minimum time, words ÷ 200 wpm, at least 20 s), timed knowledge checks graded on the server, integrity signals, 1:1 prompts, confirmations, HR approval | The e-learning content itself: the documents are short fictional summaries |
