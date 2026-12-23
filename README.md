# Pravah Onboard

AI-native 90-day onboarding for AceVector: three connected dashboards (New Joiner, Hiring Manager, HR) on one live Supabase database.
**Rules decide the numbers, agents propose, people approve.** All people and data are fictional.

> Work in progress: steps 1–4 of 7 are done (schema and seed, three live dashboards, health score with "Why?", overdue rules, HR matrix, time slider, and the role-aware assistant with grounded document search).
> The full README (architecture diagram, agent team, live-change playbook, walkthrough) comes in step 7.

## Run it

```bash
npm install
cp .env.example .env.local   # fill in keys; leave Supabase empty to use the in-memory store
npm run db:reset             # applies supabase/schema.sql + supabase/seed.sql to DATABASE_URL
npm run dev                  # http://localhost:3000 · three-pane live sync demo at /demo
npm test
```

If `DATABASE_URL` is empty, paste `supabase/schema.sql`, then `supabase/seed.sql`, into the Supabase SQL Editor.
If the database password has special characters, percent-encode them in `DATABASE_URL`.

| Script | What it does |
|---|---|
| `npm run db:seed:gen` | Regenerates `supabase/seed.sql` from `src/data/seed.ts` (the single source for the seed) |
| `npm run db:reset` | Regenerates the seed, then drops, recreates and seeds every table |
| `npm run check:realtime` | Subscribes with the publishable key, writes through the API, and reports Realtime latency and whether anon writes are blocked |
| `npm run db:inspect` | Shows Realtime publication membership, anon grants and RLS policies |
| `npm test`, `npm run lint`, `npm run typecheck` | Quality gates |

## Design system

"Soft neo-brutalism": warm off-white surfaces, ink borders with hard offset shadows, one teal accent, and muted status colours used only for status. Light is the default; dark mode keeps the same structure.

- Tokens and component classes (`.card`, `.btn`, `.btn-primary`, `.chip`, `.input`, `.expand`, `.tip-content`, `.pop-content`) live in `src/app/globals.css`. Fonts are Space Grotesk, Inter and JetBrains Mono, loaded with `next/font` in `src/app/layout.tsx`.
- Tooltips and popovers are Radix components in a portal at z-index 50 (`src/components/Tip.tsx`). They are keyboard-reachable, and a tap opens them on touch screens. Recharts tooltips use `wrapperStyle.zIndex = 50` plus `allowEscapeViewBox`.
- Each "ⓘ" button explains what a figure means, how it is calculated and what to do about it. The text lives in `src/lib/explain.ts` and quotes the same constants the rules use, so the explanation cannot drift from the maths.
- Every dashboard opens with a metric strip, followed by sections in priority order. Long lists collapse to the top 3 with a "Show all (n)" button.

## Rules vs AI (so far)

| Decided by rules (`src/lib/`) | Explained or drafted by the LLM (step 4+) |
|---|---|
| Progress = (completed + ½ · in-progress) / tasks (`rules.ts`) | Assistant answers, using role-scoped tools |
| Overdue = open and past its due date (`rules.ts`) | Nudge wording |
| Health 0–100 and its bands, every point itemised (`health.ts`) | HR summary prose |
| Who needs attention, with 1–2 actions each (`attention.ts`) | |
| Which documents answer a question: BM25 + a grounding check (`docs/search.ts`) | Wording of the answer, citing the titles it used |
| What a role may see: tool permissions (`assistant/tools.ts`) | Which allowed tool to call for a question |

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
  - An answer that didn't check any data is replaced by the rules-based answer.
  - At most 4 tool rounds.
  - The assistant is read-only: it never sends messages, approves anything or changes plans.
- **Provider** (`src/lib/server/llm.ts`):
  - `LLM_PROVIDER=groq|gemini|anthropic|none`, with a 15 s timeout and one retry (it waits for a short `retry-after` on rate limits).
  - Groq has retired `llama-3.3-70b-versatile`, which the brief names. The wrapper tries it first and moves to `openai/gpt-oss-120b` on `model_not_found`. `LLM_MODEL` overrides both.
  - The `anthropic` adapter isn't wired yet; choosing it reports "AI offline".
- **AI offline**: no key, `none`, a timeout or any error gives the same answer from the rules (`src/lib/assistant/offline.ts`), with an "AI offline" badge and the reason on hover. The three required questions are tested on this path:
  - joiner: "What should I complete this week?"
  - manager: "Who needs attention?"
  - HR: "Where are the onboarding bottlenecks?"

Health is an **early-warning indicator, not a performance judgement**. Every score has a "Why?" breakdown, and the signals always add up to 100 − score (tested). Scores have a floor of 20: past that point, more points only alarm without adding information. When the floor applies, "Why?" shows it as its own "+n" line, so the sum still holds. Tests check that no seeded joiner drops below the floor at any time-slider date from Day −7 to Day 95.

## Brief checklist

Status key: ✅ built · 🟡 partly built · ⏳ planned (the build step is named).

### A. New Joiner dashboard (`/joiner`, `src/components/JoinerDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| Personalised journey timeline, pre-joining → Day 90 | ✅ | "Your 90-day journey": phase Gantt with 3 lanes, week axis, today marker and hover cards (`Gantt.tsx`) |
| This week's tasks with Not started / In progress / Completed | ✅ | "This week": compact rows, tap to expand, joiners update their own tasks (`TaskList.tsx`) |
| Progress + "By Day 90" outcomes | ✅ | "Progress" donut (`charts.tsx`) and "By Day 90": 4 outcome bars from tagged activities (`rules.ts › outcomeProgress`) |
| Documents, policies, learning | ✅ | "Documents & learning": grouped, searchable, shows which activity links each doc |
| Manager and buddy | ✅ | "Your people" |
| Day-30 / Day-90 surveys | ✅ | "Feedback & surveys": cards that are locked, open or done; opens on Day 31 / 91 (`rules.ts › surveyOpen`) |
| Feedback received | ✅ | "Feedback & surveys" › Feedback you received |
| Assistant | 🟡 | Floating button and drawer with 3 suggested questions (`Assistant.tsx`). Answers arrive in ⏳ step 4 |

### B. Hiring Manager dashboard (`/manager`, `src/components/ManagerDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| My joiners with progress and milestone status | ✅ | Joiner cards: progress, health with "Why?", next milestone, overdue count |
| Pending / overdue | ✅ | "Pending & overdue": grouped by joiner, top 3 most urgent, "Show all (n)" |
| My responsibilities (KRA, buddy coordination, role shadowing, feedback) | ✅ | "My responsibilities": one card per joiner, 4 rows, one-click update |
| Update task status | ✅ | Expanded task row › status control; server checks permissions (`permissions.ts`) |
| Add feedback | ✅ | "Add feedback" on each joiner card and in the responsibilities card; shows live on the joiner and HR views |
| Who needs attention and why | ✅ rules · ⏳ LLM wording (step 4) | "Who needs attention" (`attention.ts`) |
| Approval queue for nudges and plan changes | ⏳ step 5 | — |

### C. HR dashboard (`/hr`, `src/components/HrDashboard.tsx`)
| Brief item | Status | Where |
|---|---|---|
| Organisation overview | ✅ | "Organisation overview": stats, health bands, overdue trend |
| Phase-wise completion (employee × Pre / Onboarding / Post) | ✅ | "Phase-wise completion" heat-map with hover details |
| Pending & overdue | ✅ | "Pending & overdue" |
| Feedback & survey insights | ✅ raw · ⏳ themes from the Insight agent (step 5) | "Feedback & survey insights" |
| Risks & onboarding health | ✅ | "Risks & onboarding health": ranked list, gauge and "Why?" (`health.ts`) |
| Department trends | ✅ | "Department trends": stacked bars |
| AI summary & recommended interventions | 🟡 | Rules-based draft now, clearly labelled; Insight agent and LLM summary in ⏳ step 5 |
| Approval queue + agent board | ⏳ step 5 | — |
| Add new joiner | ⏳ step 6 | — |

### Shared / platform
| Brief item | Status | Where |
|---|---|---|
| Supabase as single source of truth, RLS, anon read-only | ✅ | `supabase/schema.sql` |
| Realtime sync across dashboards (~1 s) and "Live" pulse | ✅ | `src/lib/client/data.tsx`. A change from someone else shows as a toast in the bottom-left (fades after 3 s, at most 2 stacked), so the header never changes width. `/demo` shows Joiner, Manager and HR side by side; each pane can be expanded or collapsed. |
| In-memory fallback with 2 s polling; footer shows the mode | ✅ | `src/lib/server/store.ts` |
| Every write creates an `events` row; Activity panel | ✅ | `src/lib/server/actions.ts`, `shared.tsx › ActivityPanel` |
| zod validation on API routes | ✅ | `src/app/api/*`, `src/lib/server/http.ts` |
| Light/dark theme, works at 390 px | ✅ | `ThemeToggle.tsx`, `globals.css` |

### AI features
| Brief item | Status | Where |
|---|---|---|
| Health score 0–100 with "Why?" | ✅ | `src/lib/health.ts`, `HealthBadge` / `WhyList` in `ui.tsx` |
| Role-aware assistant with tool calling | ✅ | "Ask Pravah" button on every dashboard (`Assistant.tsx`), `/api/assistant`, `src/lib/assistant/` (tools, loop, fallback) |
| Grounded policy answers from `documents` | ✅ | `src/lib/docs/search.ts` (BM25 + grounding check); sources open the document |
| HR insights (themes and evidence) | ⏳ step 5 | — |
| Deterministic fallback and "AI offline" badge | ✅ | `src/lib/assistant/offline.ts`; badge in the assistant header and on each fallback answer |

### Innovation
| Brief item | Status | Where |
|---|---|---|
| Time slider, Day −7 … Day 95 | ✅ (agent run on each move ⏳ step 5) | HR › "Time slider" (`TimeSlider.tsx`, `POST /api/clock`, HR only) |
| Adaptive journey (plan-change proposals) | ⏳ step 5 | — |
| Pre-joining readiness check | ⏳ step 5 | — |
| Agent team + agent board | ⏳ step 5 | — |

### Deliverables
| Brief item | Status | Where |
|---|---|---|
| GitHub repo | ✅ | `AnupamMI/pravah-onboard` |
| Tests (40+) | ✅ 56 so far | `src/**/*.test.ts` |
| Vercel deploy | ⏳ step 7 | — |
| README: architecture, playbook, walkthrough | ⏳ step 7 | This file |

## Built vs simulated (so far)

- **Built:** Postgres schema with RLS (anon can only read), Realtime sync, computed progress, health and overdue, permission-checked writes, an append-only event log, and a time slider stored in `app_clock`
- **Simulated:** identity. The role switcher is a demo with no login. Server routes still enforce what the chosen person may do.
