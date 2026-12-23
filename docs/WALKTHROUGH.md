# Walkthrough — 10 minutes

Order follows the brief's "Final walkthrough". Each step: **what to click** → *what to point at* → "what to say" (one line).

## Before you start (2 minutes, off camera)

1. `npm run db:reset` (or, on Vercel, run it locally against the same Supabase project). The clock goes back to 23 Dec = **Sneha's Day 31**, and the queue is empty.
2. Open `/demo` in light mode at 1920 px. The pair selector says **Sneha ↔ Ananya**: Joiner = Sneha, Manager = Ananya, HR = Meera.
3. Open a second browser window on `/hr?as=emp_meera` if you want to show sync across browsers.
4. If you rehearsed "Add new joiner", press **Remove demo joiner** (HR) first.

---

## 1. Three dashboards together (1½ min)

| Click | Point at | Say |
|---|---|---|
| `/demo` | The three panes and the **Live** chip in each | "One live database, three views: the joiner, her manager and HR — no refresh anywhere." |
| Joiner pane | Metric strip (Day 31, progress 35 % vs expected 81 %), *This week*, the Gantt | "Sneha sees her 90-day journey and exactly what's due this week." |
| Manager pane | *Who needs attention* → Sneha, **Why?** popover | "Ananya sees who needs her and why — every point of the score is explained." |
| HR pane | *Organisation overview*, *Phase-wise completion* heat-map | "HR sees the whole org: bands, overdue trend and an employee × phase matrix." |

## 2. Move an activity to completed and show where it appears (1 min)

| Click | Point at | Say |
|---|---|---|
| Joiner pane → *This week* → **POSH & PII Training** → *Completed* | The toast bottom-left in the other panes | "Sneha completes POSH…" |
| Manager pane | Sneha's progress and health number change; the overdue count drops | "…Ananya's view updates within a second: progress up, health up, one less overdue item." |
| HR pane | Heat-map cell for Sneha · Onboarding, *Activity* panel | "HR's matrix and the activity log update too — every write is logged." |

> Tip: if you want the adaptive-journey step to show the "move Functional Business Overview" change too, do step 2 **after** step 4, or set POSH back to *In progress* first.

## 3. AI assistant (1½ min)

| Click | Point at | Say |
|---|---|---|
| Joiner pane → **Expand** → teal **Ask Pravah** button → "What should I complete this week?" | The answer, the "Checked: get_my_tasks" line | "Answers come from her real tasks through role-scoped tools — the LLM only words them." |
| Ask "When is the POSH training due?" | The **Sources** chip (POSH overview) → opens the document | "Policy answers are grounded in documents, with sources." |
| Ask "What's the maternity leave policy?" | "I don't know — ask Meera Joshi" | "If the documents don't cover it, it says so and names who to ask — no guessing." |
| Collapse; HR pane → Ask Pravah → "Where are the onboarding bottlenecks?" | Answer + "AI on" badge | "Each role sees only what it may see; a joiner asking about bottlenecks is refused." |

## 4. Agents + approval + adaptive journey (3 min) — the main part

| # | Click | Point at | Say |
|---|---|---|---|
| 1 | HR → *Time slider* → click **Day 31** (or drag off and back) | "agents run in 1.5 s…" under the day number | "Moving time wakes the Coordinator." |
| 2 | HR → scroll up to **Agent board** | Lines arriving; header *Trigger: Time slider · Day 31 for Sneha* | "Every run has an id, a trigger and a duration — and it's logged." |
| 3 | — | **Risk** "Sneha is Needs support (30/100)", **Journey** line, **Nudge** "Business Orientation … 30 days late — drafting reminders …; escalation to Meera" | "Each agent reports in plain English: rules found the facts, the LLM only wrote the wording." |
| 4 | — | Last line "…Nothing is sent until a person approves it", **LLM wording** chip | "Agents only propose; max 20 messages and one LLM call per run." |
| 5 | — | Inbox badges in the Manager and HR headers | "Each person sees only what's theirs to approve." |
| 6 | Manager → **Approval queue** → **Journey agent · Plan change** (Sneha) | *Why?* bars (survey 2/5, days late); *Proposed changes*: Add buddy check-in (Pooja, due 26 Dec), Move FBO (old dates crossed out) | "The plan adapts to Sneha — with the reason and the exact change on screen." |
| 7 | **Approve plan change** | Joiner pane → journey: *Buddy check-in (30 min)* with **Adapted**; hover for the reason | "One human click, and her plan changes live in all three panes." |
| 8 | — | HR board: new short run "Plan change approved · Checking Sneha" | "The approval triggers a small follow-up run just for Sneha — no duplicates." |
| 9 | Manager → a **Reminder** → **Edit** → change a few words → **Save & approve** → *Recently decided* | **Sent (SIMULATED)** | "Managers can reword it; sending is clearly simulated." |
| 10 | HR → **Escalation** card → **Dismiss** → reason "Spoke to her today" | Card leaves the queue | "Escalations to HR are never automatic — a person decides." |

## 5. Beyond the brief (2 min)

| Click | Point at | Say |
|---|---|---|
| HR → **Add new joiner**: "Tara Kulkarni", Product, Associate Product Manager, Kavya Rao, Arjun Menon, date = today + 3 → **Add joiner** | Success line "Product 90-day plan, 26 tasks" | "The Journey agent picks the Product template and builds her whole plan." |
| HR → Agent board | "3 days before Day 1 for Tara: laptop & access not ready — drafting reminder to IT" (+ Kavya, Meera) | "The pre-joining check makes sure nobody arrives to a missing laptop." |
| HR → **Journey templates** → Product 90-day plan | Activities with phase, owner, days | "Templates are data: adding a journey is rows, not code." |
| HR → Time slider → **Day 8** | Sneha's survey disappears; the queue only shows proposals made by Day 8 | "Time travel is consistent: nothing from the future leaks into the past." |
| HR → AI summary | **Insight agent** chip, themes with quotes | "Insight finds themes with real quotes; the LLM only summarises them." |
| Header theme toggle → dark | — | "Light and dark, works down to a phone." |

## 6. With 2 more days (30 s)

"Real login with per-role RLS, real Slack/email delivery behind a flag, a template editor with versioning, an evaluation set for the LLM parts in CI, and calendar integration for milestones."

---

## 2-minute fallback version

Use this if time is short or the network is slow. If the LLM is slow or offline, everything still works with "Template draft" / "AI offline" labels: say so, it's a feature.

1. `/demo` → "Joiner, manager and HR on one live database." (10 s)
2. Joiner → POSH → *Completed* → point at Manager and HR updating. "Live, no refresh." (20 s)
3. Ask Pravah (Joiner) → "What should I complete this week?" "Grounded in her tasks." (20 s)
4. HR → Time slider → **Day 31** → Agent board fills. "Agents find the problems and propose." (25 s)
5. Manager → Plan change → **Approve plan change** → Joiner shows **Adapted**. "A person approves; the plan changes everywhere." (30 s)
6. HR → Add new joiner (Product, +3 days) → board line "laptop & access not ready — reminder to IT". "Pre-joining check and templates as data." (15 s)

**Recovery:** a pane looks stale → reload that pane (the state is in Postgres). The agent board is empty → **Run agents now**. The queue is cluttered → `npm run db:reset`.
