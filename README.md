# Pravah Onboard

## Read this first

AI-native 90-day onboarding, built for the AceVector challenge: three connected dashboards (New Joiner, Hiring Manager, HR) on one live database, plus a team of six agents: rules decide, AI writes and explains (a Coordinator plus Risk, Journey, Follow-up, Analyst and Helpdesk). They spot trouble early and **propose** what to do. **Rules decide the numbers, agents propose, people approve.** (HR can switch on **Autopilot** for low-risk reminders and welcome emails only; it's off by default.) All people and data are fictional.

**Live:** https://pravah-onboard.vercel.app · three panes side by side: [/demo](https://pravah-onboard.vercel.app/demo) · no login, pick a person in the header · **Video:** [4 min walkthrough](https://drive.google.com/file/d/1M6-Q6b62rWxkBMWsFDtiNWt-pqh1b_0c/view?usp=sharing)

**2-minute tour** — what makes Pravah different: *Pravah learns*, *a tick isn't proof*, *spots problems early, a person approves*.
1. Open [/demo](https://pravah-onboard.vercel.app/demo): the joiner pane is **Sneha** (Day 31, falling behind), next to her manager Ananya and HR.
2. In Sneha's pane, **POSH & PII Training**: open both documents, pass the short knowledge check, acknowledge. It turns **Verified** (not self-reported), and the Manager and HR panes update live; her health score goes up, with the "Why?" for every point.
3. In the HR pane, open the **Approval queue** and approve an agent proposal (for example the buddy check-in for Sneha): the plan changes in every pane, with a 10-second Undo. Agents only propose; rules decide the numbers.
4. Open **Ask Pravah** (bottom right) as Sneha: "What should I complete this week?" — answered from her real tasks, with what it checked.

The demo resets every night, so what you change on Sneha comes back the next morning.

**More**
- **Ask Pravah** with a policy question: "Can I work from home in my first month, and how many sick days do I get?" — each part is answered from its source, with citations, or "I don't know — ask …".
- On `/hr`, the left sidebar opens one section at a time (Overview, People, Feedback, AI, Tools; `/manager` works the same way): the agents' findings, the approval queue (approve → 10-second undo), and every score's "Why?".
- HR › Tools › **Time slider**: jump Sneha to Day 8 or Day 89 and watch every number recompute.
- **Meetings** (on every dashboard): Sneha's Day-30 check-in was missed and Ananya is double-booked on 29 Dec. Postpone a meeting, or approve the Follow-up agent's reschedule, and the notices appear as "Demo — not really sent". "Add to calendar" downloads a real .ics file.
- HR › **AI Control Room** › **Autopilot: low-risk actions** (off by default; the nightly reset turns it off): switch it on and run the agents. Reminders to joiners about their own tasks, buddy check-in suggestions and new joiners' welcome emails are approved by Autopilot ("Auto-approved by Autopilot", with Undo); escalations, POSH / compliance, messages to managers or HR, plan changes, meeting moves, exits, manager briefs, success measures, KRAs and IT reminders show "Needs a person".
- Sneha's page › **Recommended for you**: up to 3 items, each with a "Why:" built from her data (a low Day-30 survey and pulses, "Not really" to having someone to ask). Ananya sees the same reasons on Sneha's card. On `/hr`, **AI did this for you** counts the last 7 days' AI work, with "≈ hours saved" labelled as an estimate: fixed, listed minutes per task (hover the ⓘ).
- The top of Sneha's page, **Your first 90 days**: AceVector's 22-activity plan as her table — what to expect, what Pravah's AI does (only what works today), a timeline with "You are here" on Day 31, her status per row (13 overdue), and "By Day 90, you will…". Managers and HR open it from **First 90 days**. Joiners see it first as a **Map** (Map | Table): a mini-map that opens a game-style world map — four regions, a road through the 22 stops, "You are here", a route to the next objective, fog over what's ahead and four mystery chests — Rohan has three open (a past joiner's tip, the welcome kit, his cohort invite); Sneha's are all locked. Managers and HR get the same map, view-only, under the Map tab (they start on the table).
- HR › **Add new joiner** → the agent drafts the **pre-joining pack** at once: welcome email, manager brief, 30/60/90 success measures, KRAs, manager & buddy call slots and the IT readiness reminder (AI-written, or the rules if the AI is offline or a draft fails the checks). Open it from **Pre-joining pack** on the joiner's card or **Draft with AI** on a pre-joining task: edit, approve, regenerate. The seeded joiners show theirs "written by rules (demo seed)"; Aarav sees his welcome email and confirmed KRAs on his page.
- HR › AI › **What worked for past joiners**: onboarding habits that went with good outcomes in a *fictional earlier cohort (demo data)*, each with its lift and sample size, and "correlation, not proof". Neha's card for Priya suggests a mentor in her role (who opted in) with the reason and **Book shadowing session**; Aarav's and Sneha's cards show **go-live readiness** against successful past joiners — Rahul or Ananya approves go-live or extends it. Joiners get **Learn your role**: a learning plan from the approved learning path ("Make my plan with AI"), a practice checklist with its sources and their mentor's name. Patterns with fewer than 10 people in a group are marked **Early signal (small sample)** and never acted on.
- HR › **AI Control Room** › **How the agents learn**: each decision the agents make (at-risk intervention, reminder send time and tone, welcome email), its strategies' +/− results, success rate and cases, the current favourite and whether it's exploring. Every proposal says which strategy it chose and how often it worked. History is synthetic demo data (fixed seed); real outcomes update it live. Reject a proposal and watch the −1 land; managers see **AI saved you ≈ X hours this week (estimate)**.
- HR › Tools › **Integrations** › **Simulate new hire**: a sample Keka event arrives and you see each step — joiner created, the plan for their department and role, the AI pre-joining pack, meeting proposals, the agents' run. Every dashboard has a **Morning brief** button ("Send to me (demo)"). Kavya Rao (a manager) holds skip-level conversations: **Skip-level** in her sidebar prepares Day-45 talking points. HR › Feedback › **CEO cohort questions** shows anonymous questions by theme. Kabir's page has the **Functional Business Overview**: a 2-minute summary and a check that verifies the activity.
- **Change request (b) live:** as Rohan (Day 84), Feedback & surveys › 30-Day Survey › **Update my answers**, rate 2: the Journey agent proposes a buddy check-in with Pooja in Ananya's approval queue. The latest answer counts; the earlier one stays in the history.

**What's new (built 27 Dec 2026 – 1 Jan 2027)**
- **Plan + journey:** AceVector's 22-activity plan as each joiner's "Your first 90 days" table, with what the AI does per row (20 of 22 live).
- **Game-style journey map:** a mini-map on the joiner's Home opens a full-screen world map — four regions, a road through the 22 stops, "You are here", a route to the next objective, fog, four mystery chests and an Objectives list; fit to screen, smooth pan and zoom. Managers and HR open the same map, view-only, from **First 90 days**.
- **Joiner sidebar + next objective:** the joiner's page has a sidebar like the other dashboards, and Home leads with the one thing to do next and why.
- **Landing page bookshelf:** "What's inside" is a 3D bookshelf; open a book to read about a feature.
- **Autopilot:** HR can let low-risk reminders, buddy check-ins and welcome emails approve themselves (off by default, with Undo); everything else still needs a person.
- **Pre-joining pack:** welcome email, manager brief, success measures, KRAs, call slots and the IT reminder, drafted at once; a person approves.
- **Past-cohort learning:** what worked for a fictional earlier cohort, mentors in the same role, go-live readiness, AI learning plans.
- **Outcome learning:** the agents score their strategies by results (Thompson sampling, only for low-stakes choices: we don't experiment on joiners who need help); small samples are shown but never acted on.
- **HRMS connector:** Keka, Darwinbox, greytHR and BambooHR new hires become a joiner with a plan, a pack and meetings.
- **Morning briefs:** by role, every name and number from the data.
- **Skip-level prep:** Day-45 talking points for the skip-level manager only.
- **CEO cohort questions:** anonymous, grouped into themes with counts.
- **Business overview:** a 2-minute summary and a check whose pass verifies the activity.

The demo is shared — the time slider is per browser, so use it freely; the data resets every night.

**Demo people:** joiner **Sneha Iyer** (Day 31, falling behind) · manager **Ananya Sharma** · HR **Meera Joshi**. Other joiners: Aarav, Priya, Rohan, Kabir. Demo date 23 Dec 2026, when progress is Aarav 75 · Priya 45 · Rohan 90 · Sneha 35 · Kabir 60, as in the brief. Demo data resets every night (around 3:30 AM IST).

**Real vs demo.** Real: the database and live sync, every rule and score, permission checks on every server route, the agents and the approval flow, the AI calls (Groq, optional Gemini) with an audit row for each, and the rules-based fallback ("AI offline"). Demo: who you are (a person switcher, no login), sending (approved reminders, escalations and letters say "Demo — not really sent"), the date, HRMS check-in times and the policy documents' content. [Full table](docs/ARCHITECTURE.md#built-vs-simulated).

**Run locally**

```bash
npm install
cp .env.example .env.local   # optional: leave it empty → in-memory store, AI offline, every feature still works
npm run dev                  # http://localhost:3000 · /demo for three panes
npm test                     # 1024 tests · npm run lint · npm run typecheck
```

With Supabase: fill in the Supabase variables, then `npm run db:reset` (schema + seed). More in [Setup](docs/ARCHITECTURE.md#setup).

**Known limitations, in short:** no real login yet; each role's view is filtered on the server for display, and this is not access control until real login exists ([draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1)) · health thresholds are assumptions to calibrate · keyword (BM25) retrieval misses some paraphrases (Retrieval eval (offline, no LLM): 96% (55/57); no live-model eval yet) · single tenant · nothing is really sent. [Details and next steps](#known-limitations--next-steps).

**More:** [Architecture & features](docs/ARCHITECTURE.md) · [AI: assistant, agents, limits, audit](docs/AI.md) · [Testing](docs/TESTING.md)

## Known limitations & next steps

| Limitation | Next step |
|---|---|
| **Demo identity, no real auth.** The person switcher (`?as=`) decides who you are. Every write and every assistant tool is permission-checked on the server for the person chosen. Each role's view (`/api/state`) is filtered on the server for display; this is not access control until real login exists, because anyone can pick any person. | Real login with identity from the session, not the URL — built in [draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1), not merged. |
| **Each role's view is filtered on the server for display; this is not access control until real login exists.** The public (anon) Supabase key can read the demo tables the browser uses for live sync (people, plans, tasks, feedback, proposals, agent messages, activity, documents, pulses). Sensitive tables are server-only: letters, exits and exit surveys, anonymous questions, Joiner Circle, AI logs and usage, knowledge-check attempts, pods, relocation and pre-joining documents. | Real auth + per-role RLS policies (a joiner reads their own rows, a manager their joiners'), and Realtime on those policies — built in [draft PR #1](https://github.com/AnupamMI/pravah-onboard/pull/1), not merged. |
| **Real login and per-role database security are built but not merged.** | [Draft pull request #1](https://github.com/AnupamMI/pravah-onboard/pull/1) (branch `feat/auth-rls`): Supabase Auth with Google / Microsoft, the server takes the person only from the session, per-role RLS keyed to `auth.uid()`, all tested offline (1118 tests on the branch, including 71 for RLS and 33 for auth); not deployed, migration not applied. Design and rollout in its [docs/SECURITY.md](https://github.com/AnupamMI/pravah-onboard/blob/feat/auth-rls/docs/SECURITY.md). |
| **The demo is shared.** Writes are visible to everyone until the nightly reset; the time slider is a per-browser preview with writes off. | Real accounts (above), or one sandbox per visitor. |
| **Health thresholds are assumptions.** Points per signal and the bands (`HEALTH` in `src/lib/health.ts`) are configurable defaults, not fitted to data. | Calibrate on real outcomes (who left early, who struggled at Day 90); review the bands with HR. |
| **Document retrieval is BM25** with a grounding check, part by part, over the documents and the HR-approved FAQ (`src/lib/docs/`). Fine for a small policy set; misses paraphrases (the eval set's 2 misses out of 57). | Hybrid search: BM25 + embeddings in pgvector, measured on the same eval set. |
| **Single tenant.** One company, one set of templates and policies. | A tenant id on every table, enforced by RLS. |
| **Nothing is actually sent.** No email, Slack or call; approved items are logged and labelled as demo. | Slack / email delivery behind a flag, with receipts in `events`. |
| **Free-tier AI.** When a model's free limit is used up the app moves down the chain and finally to rules, so wording can be plainer on a busy day. The `anthropic` provider is not wired. | Paid tier or a self-hosted model for production traffic. |
| **Fictional content.** Policy documents are short fictional summaries; the company on letters is fictional and the PDF says SAMPLE. | Load the real handbook and templates. |

The in-memory store (no Supabase variables) is for local runs only; it isn't shared between serverless instances. Daily AI limits (Ask Pravah per person, anonymous questions per network address) are atomic counter rows in the database, so they hold across instances. More in [What I'd do with 2 more days](docs/ARCHITECTURE.md#what-id-do-with-2-more-days).

## Documentation

| | |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | At a glance, problem and users, architecture, data model, live sync and the time-slider preview, every feature (reviews, pulse, pods, exits, letters, Joiner Circle, arrival, evidence-based completion), design system, setup, env vars, deploy and the nightly reset, the live-change playbook, the brief checklist, built vs simulated |
| [docs/AI.md](docs/AI.md) | Rules vs LLM, AI cost and limits, the AI Control Room and audit, the agent team, Ask Pravah (tools, partial grounding, the FAQ, guardrails, the eval set), the anonymous question box |
| [docs/TESTING.md](docs/TESTING.md) | What the tests cover, the Ask Pravah eval set and its pass rate, database tests on a throwaway Postgres, load test and Lighthouse (with dates) |
