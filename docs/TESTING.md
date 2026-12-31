# Testing

[← README](../README.md) · [Architecture & features](ARCHITECTURE.md) · [AI](AI.md) · [Testing](TESTING.md)

```bash
npm test            # 812 Vitest tests, no network, no live database, no model calls
npm run lint        # ESLint, zero warnings (--max-warnings 0 in CI-style runs)
npm run typecheck   # tsc --noEmit
npm run build       # production build (next build); npm start serves it — used for the load test and Lighthouse
```

## What the tests cover

All tests live next to the code (`src/**/*.test.ts`) and run on the in-memory store or a throwaway Postgres; none touch the live Supabase or call an LLM (models are faked where a test needs one).

- **Rules:** progress, health and its "Why?" sum, overdue, phases, survey windows, outcomes; the brief's progress figures at the demo date (75 / 45 / 90 / 35 / 60).
- **Permissions:** every assistant tool per role, HR-only pages and routes, `/api/state` filtered per role for display (a joiner's view leaves out other joiners' rows, proposals about them, agent runs and admin events). This filtering is not access control until real login exists: in the demo anyone can pick any person ([draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1) adds sessions and per-role database security).
- **Agents:** idempotent runs, guards, approvals with undo, plan changes, time-travel consistency (`timeline.test.ts`, including live-change playbook (b)).
- **Your first 90 days** (`journeyView.test.ts`): the 22 activities with their exact titles, phases, timings and what-to-expect lines on every department plan, KRA confirmed by the joiner, a cohort meeting per joiner, the exact percentages and the brief's 15 scenario checks, phase-wise completion including the new activities, status chips, "You are here" (before Day 1 too), the timeline columns, the AI column showing live rows only, and the By-Day-90 mapping and rings.
- **Journey map** (`journeyMap.test.ts`): the four stages hold the 22 activities in order with the boxes after their milestones; stop status from task data (verified, overdue wins, ahead when not yet open); Sneha's and Rohan's stops; "You are here" per joiner and before Day 1; box unlock rules (Rohan 3 open, Sneha 0; in progress keeps it locked); rewards are real and never points; Map for joiners and Table for managers/HR; reduced motion turns off the pulse and box animation; the winding and vertical layouts.
- **Recommended for you** (`recommend.test.ts`): Sneha's and Priya's items and reasons from the seed (scores, missed questions and attempts in the text, the manager's voice), no refresher for a single passed check, max 3 and no duplicates, the plan fallback, scoping (buddy sees none), rules text without an LLM, a rewording that changes a number is rejected and a good one cached, a copied line shows as rules wording without an offline badge, a bad reply falls back.
- **AI did this for you** (`workSaved.test.ts`): counts from a fixed event set with decoys just outside the window, Ask Pravah answers once per question per day (tool steps, repeats and setup calls don't add), people's approvals vs Autopilot / system, the hours maths and the documented minutes, the seeded numbers after the reset's agent run (≈ 2 h), HR only.
- **HRMS connector, briefs, skip-level, CEO cohort, business overview** (`prompt6.test.ts`): each platform's adapter (Keka, Darwinbox, greytHR, BambooHR) and date formats, the webhook's secret (503 / 401) and validation (400, nothing written), the right template per event (Technology 22 tasks, HR 26, Product 26), the pack and meetings, the steps, "Simulate new hire" and the reset removing it all; the morning brief per role and the polish check (an invented number or name, a dropped number, a different item count are refused); skip-level visibility (the skip-level manager and HR only; not the joiner or their direct manager; the joiner sees only "being prepared"); anonymous cohort questions (no person stored, names redacted, no event; keyword and AI grouping, a label with a name refused); the overview summary (rules offline, numbers checked, second model) and the check verifying Kabir's activity; the pack using the welcome-email strategy (and short when it leads; a rewrite counts −1); the new card counts and the manager card; 20 of 22 AI rows live; the 14 seeded proposals and no Prompt 6 LLM call on reset.
- **Outcome learning** (`learning.test.ts`): each reward rule (done within 3 working days, ignored, pulse up/down, meeting held, rejection and undo = −1), Thompson sampling with a fixed seed (reproducible draws, strong favourites win, close ones are explored, live results move the favourite and change the at-risk plan change), the small-sample guard (a strategy or pattern under 10 cases is shown but the default is used), the 14 seeded proposals identical to the fixture captured before the change (`__fixtures__/seedProposals.json`) with 23 choices recorded and none exploring, live reward events written by dismiss / task complete / pulse / meeting done / the ignored sweep (one reward per choice), the panel and proposal lines per role, HR's learning-update count and the manager card scoped to their joiners.
- **Past-cohort learning** (`pastCohort.test.ts`): the fictional earlier cohort (60 past joiners, behaviour and outcomes only — no personal attributes; migration 027 = the code), pattern maths on a fixed dataset (lift, sample sizes), the validator rejects AI sentences with wrong numbers or no "correlation", mentor ranking (opt-in only, same role first, extra personal fields change nothing), the joiner sees only the mentor's name and role, booking shadowing adds no proposal, the new "behind a pattern" recommendation (existing order and max 3 kept), go-live readiness signals and the manager-only decision (approve / extend, never the agents), map tips from patterns with the curated fallback, the learning plan (validator, second-model check, rules fallback offline), the card's new counts, and the seed unchanged (75/45/90/35/60, 14 proposals, no learning LLM call on the reset).
- **Pre-joining pack** (`prejoinPack.test.ts`): add joiner → the six drafts via the rules fallback, with the joiner's own facts; call slots from the meetings engine (before Day 1, no double-booking, booked on approval); every rules draft passes the AI checks; the checks reject invented names, people outside the pack, dates, times and links; an AI draft is used only if it passes (one batched call, the model recorded); Autopilot sends only the untouched welcome email; KRAs need the approved success measures, then the joiner's confirmation; who sees what; sent drafts are never rewritten; the agent fills packs for pre-Day-1 joiners with no LLM call on the reset trigger; the seed's 20 rules drafts, exact percentages and the same 14 proposals; the AI column and the card's new counts.
- **Autopilot** (`autopilot.test.ts`): every proposal type classified (unknown → a person), auto-approval through the same path and events as a person plus `nudge.auto_approved`, never an always-human type, people win, idempotent on a second run, Undo, HR-only switch, the reset turns it off.
- **Atomic writes:** every write is all-or-nothing, and a stale write gets a 409 with nothing written.
- **AI layer:** the model fallback chain (rate limits, pacing, skip-when-exhausted), the empty / invalid reply retry on the next model, the AI audit rows and masking, Langfuse wiring, daily limits as atomic counter rows.
- **Ask Pravah:** grounding, partial grounding of multi-part questions, the HR-approved FAQ as a cited source, the offline answers to the three required questions, and the eval set below.
- **Shared demo safety:** the time slider is a per-browser preview (the clock never moves, writes are refused with 409 and the note, `TIME_SLIDER_MODE=shared` restores the old clock), and the nightly reset (`CRON_SECRET` required, the brief's figures come back, AI tables and human review decisions kept).
- **Copy:** plain-language limits on UI text, dead links, landing art.

## Ask Pravah eval set

`src/lib/assistant/evalSet.ts`: 57 questions people in each role really ask (joiner 16, manager 16, buddy 13, HR 12), each with the facts a correct answer must contain, the source it must cite, and whether it must say "I don't know — ask …" (including multi-part questions where only one part is covered). It includes calendar questions and questions about another person outside the asker's scope, which must get the role-worded refusal ("I can only answer about you — for Rohan, ask your manager or HR."). `eval.test.ts` answers them offline — retrieval, partial grounding and tool routing, with the rules-based wording and no model call — and prints the pass rate.

| Role | Passed |
|---|---|
| Joiner | 16 / 16 |
| Manager | 15 / 16 |
| Buddy | 12 / 13 |
| HR | 12 / 12 |
| **All** | **55 / 57 (96%)**, measured on 30 Dec 2026 |

The two misses are paraphrases keyword retrieval can't bridge: "What is the PF contribution?" (the document says "12% of basic salary … matched by the employer") and "When is the IT helpdesk open?" (the hours line says "Help: … 9 am–7 pm"). The test requires at least 90% and fails on any new miss; every "I don't know" case must pass (the assistant must never answer what the sources don't cover).

## Database tests on a throwaway Postgres

`src/test/pgHarness.ts` starts PGlite (real Postgres compiled to WebAssembly, in memory), stubs the Supabase-only parts (roles, `auth.uid()`, `realtime.send`) and loads `supabase/schema.sql` + `supabase/seed.sql` exactly as `db:reset` does. `demoResetSql.test.ts` checks that the nightly `demo_reset()` leaves every demo table identical to a fresh `db:reset`, keeps the AI tables and a person's own scenario review, keeps the events log append-only, and can't be run by `anon` or `authenticated`.

## Performance (measured, with dates)

- **Load test** (measured locally on 29 Dec 2026: production build, in-memory store, `LLM_PROVIDER=none`, read-heavy browsing with about 10% task-status writes): 25 and 50 concurrent users for 90 s each, p95 ≤ 41 ms, 0 errors (409s only for conflicting writes). Load tests never run against the live site.
- **Lighthouse** (measured locally on 30 Dec 2026: production build, in-memory store, `LLM_PROVIDER=none`, mobile emulation, one run per page): accessibility **100** on `/`, `/joiner`, `/manager`, `/hr`, HR › Tools (time slider) and `/hr/ai`; CLS 0 on all of them. Performance on this laptop: landing 91, dashboards 69–74, AI Control Room 52 (lab numbers vary from run to run and machine to machine). The preview banner and date chip were also checked with axe (WCAG 2.2 AA, light and dark): no violations.
