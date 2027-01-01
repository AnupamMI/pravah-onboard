# AI: assistant, agents, limits and audit

[← README](../README.md) · [Architecture & features](ARCHITECTURE.md) · [AI](AI.md) · [Testing](TESTING.md)

What the LLM does and doesn't do, the agent team, Ask Pravah, the anonymous question box, cost controls and the AI audit.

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
- Agents only propose. Messages, escalations and plan changes need a human approval click. The one opt-in exception is HR's **Autopilot** (off by default, turned off by the nightly reset): it approves only low-risk reminders to joiners, buddy check-ins and new joiners' welcome emails, through the same approval code, and can be undone ([Architecture › Autopilot](ARCHITECTURE.md#autopilot--low-risk-proposals)). Anything simulated says so in the UI: **“Demo — not really sent”** (or “demo” on a step).
- Document, survey and feedback text is fenced as data, never instructions.
- The assistant answers policy questions only from documents, or says "I don't know — ask {owner}".
- **AI capacity on free tiers (`src/lib/modelChain.ts`, `src/lib/server/llm.ts`).** Every call runs down a fallback chain. Ask Pravah, the anonymous helpdesk and the review pack use `gpt-oss-120b → gpt-oss-20b → qwen/qwen3.8-27b → Gemini → rules`; agent drafts and Analyst wording, content gaps, summaries, triage, attention insights, expectations and knowledge-check questions use `gpt-oss-20b → qwen3.8-27b → Gemini → rules`. Gemini (free tier) joins only when `GEMINI_API_KEY` is set. Each model has its own free-plan limits (100 requests and 200K tokens a day, 10 requests and 8K tokens a minute). The app counts each model's requests and tokens per day (`ai_usage` rows `model:…` / `setup:…`) and remembers what the provider said (`x-ratelimit-*` headers, 429 resets) in `ai_cache`. A model that is used up today or waiting on a 429 reset is **skipped, never retried**; calls to one model are queued (no parallel bursts) and paced under its per-minute limits, and a live call that would wait more than 3 s moves on to the next model. Timeouts and the app's own daily budget go straight to the rules. The answer looks the same whichever model wrote it; the AI log and Langfuse record each attempt's model, and a backup's row says why, e.g. "backup model — gpt-oss-120b: today's requests used up". Validation and masking are the same code for every model (qwen's hidden reasoning is stripped). Ask Pravah keeps prompts small: the last 4 turns, 800 characters each; tool results cut at 3,500 characters; 600 reply tokens.
- **Setup is kept apart by model.** Groq's limits are per organisation and per model, so a second key wouldn't help; instead `scenario:warm`, `quiz:warm` and `chips:warm` use only the setup model (`SETUP_MODEL`, default `qwen/qwen3.8-27b`) and refuse a live model. Their calls are counted as setup and not against the live daily budget, and qwen is a live backup only on a day setup hasn't used it. They stop on their own at `SETUP_DEADLINE` (default 31 Dec 2026 12:00 IST) and refuse to start after it, so the live quotas are fresh on send day.
- **Suggested questions cost nothing live.** `npm run chips:warm` answers each role's suggested questions for the demo people, against the seed data, with the setup model. A personal answer is cached with the tool calls it used and a fingerprint of their results; live, it is served (labelled cached) only while re-running those tools for that person gives the same data. It stays valid after `db:reset` and is never stale. Document answers go to the role-level cache. A fresh live AI answer to a suggested question is cached the same way.
- No key, `LLM_PROVIDER=none`, a timeout or a 429 on both models → the deterministic fallback with an "AI offline" or "Template draft" label. Every feature still works.
- Secrets: only in `.env.local` (git-ignored) and Vercel env vars; `SUPABASE_SERVICE_ROLE_KEY` is imported only by `server-only` modules.

Health is an **early-warning indicator, not a performance judgement**. Every score has a "Why?" breakdown, and the signals always add up to 100 − score (tested). Scores have a floor of 20: past that point, more points only alarm without adding information. When the floor applies, "Why?" shows it as its own "+n" line, so the sum still holds. Tests check that no seeded joiner drops below the floor at any time-slider date from Day −7 to Day 95.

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

"Recommended for you" (`src/lib/server/recommendations.ts`) shares the attention insights' small-model chain, usage line and audit feature (`attention`): one batched call may reword the joiner's "Why" lines, used only if every number stays the same, cached per line; otherwise the rules text.

`npm run quiz:warm` is a setup script (knowledge-check questions, 2-minute summaries and attention insights) and isn't counted against the budget. `npm run scenario:warm` is counted (and audited), so its calls show in the AI Control Room.

## AI Control Room (HR)

HR › **AI Control Room** (`/hr/ai`) shows the AI layer's internals. It lives in HR's sidebar, AI › **AI Control Room** (`/hr?section=ai-control-room`, which opens the page; not in the top nav), with one status dot on that entry — teal and pulsing while an agent run is in progress, red when urgent items wait, the state also in the entry's accessible name, and repeated on the AI group's heading while the group is closed — and HR › AI › What your AI team found opens with a small **AI core** card (the static SVG core, so `/hr` loads no three.js): one plain line ("AI ready · last check 2 h ago · 7 urgent waiting" — AI usage numbers stay in the Control Room), and "Open AI Control Room" / "Run agents now". The HR page has one left sidebar with five groups — Overview · People · Feedback · AI · Tools — and shows one section at a time (`/hr?section=approvals`, so a reload or a link keeps it; `src/lib/hrTabs.ts`, `src/components/HrNav.tsx`). Only Overview loads with the page; each other group's code loads when it's opened (or when the browser is idle). Old `?tab=` and `/hr#section` links open the right section. Every number is real: it comes from the agent runs (`agent_messages`), the approval queue (`nudges`) or the AI log (`ai_calls`), aggregated in one pure, tested module (`src/lib/controlRoom.ts`). With no data, the page says "No runs yet — press Run agents now" and never shows placeholder numbers.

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
- **Load test** (measured locally on 29 Dec 2026: production build, in-memory store, `LLM_PROVIDER=none`; read-heavy browsing with ~10 % task-status writes): 25 and 50 concurrent users for 90 s each, p95 ≤ 41 ms, 0 errors (409s only for conflicting writes, as designed). Live data was never used.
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

## Past-cohort learning (fairness, "correlation, not proof")

Pravah learns what worked from a **fictional earlier cohort (demo data)**: 60 past joiners (`src/data/pastCohort.ts`, table `past_cohort`), not the five current joiners.

- **Code decides every number.** Which habits went with good outcomes (a 90-day review of 4+ and still here at 12 months), the lift, the sample sizes, the mentor ranking and the go-live readiness score all come from `src/lib/pastCohort.ts`. The AI only rewords a pattern for HR, and a sentence is used only if every number in it matches the computed stats, it keeps the sample size and says it's a correlation; otherwise the rules sentence stays.
- **Correlation, not proof.** Every pattern is shown with its lift and both group sizes and the words "correlation, not proof". Joiners who finished shadowing early may differ in other ways; the patterns suggest a step, they never judge a person.
- **Fairness.** Only onboarding behaviour and outcomes are stored and used. No age, gender, college, location or any other personal attribute exists in the data; mentor names are there only to introduce someone.
- **Privacy.** A joiner sees only their mentor's name, role and "mentor". Managers see the reason, never scores. Reviews and scores are HR-only.
- **People decide.** The manager books shadowing and approves or extends go-live (readiness is "an estimate, not a fact"); nothing is automatic and nothing is added to the approval queue. The AI learning plan is made on demand, validated against the approved learning path and checked by a second model; otherwise the rules plan. No LLM call on the nightly reset.

## Outcome learning (rewards, Thompson sampling, small samples)

The agents learn which approach works from **results**, not from whether a box got ticked.

- **Decisions they learn.** How to help an at-risk joiner (a buddy check-in, a manager 1:1, or a refresher / mentor-shadowing session), when to send a reminder (morning or afternoon) and in what tone (friendly or firm), and whether a welcome email should be short or detailed.
- **Rewards.** +1 when it worked: the task was done within 3 working days, the next pulse went up, or the meeting happened. −1 when it didn't: ignored past 3 working days, the pulse dropped, or a person said no because it was the wrong recommendation. 0 while we're still waiting. Rules score every result (`src/lib/learning.ts`); no AI is involved.
- **A ‘no’ only counts against a strategy when the recommendation itself was wrong.** When HR or a manager says no to a proposal ("Not now", or undoing an Autopilot approval), they can pick a reason in one click: *Wrong recommendation* · *Person unavailable* · *Policy / timing* · *Already handled* · *Other* (the default). It's stored on the decision (`nudges.reject_reason`, written by the server route only). Only *Wrong recommendation* is −1 for the strategies that proposal chose. *Person unavailable*, *Policy / timing* and *Already handled* are recorded (reward 0) but change no score: they say nothing about whether the approach works. *Other* and an undo count as neutral (0) unless the person picks *Wrong recommendation*. Any of them closes the choice, so a later result can't score a proposal nobody used. (A person rewriting the welcome-email draft still counts −1 for its style.)
- **Probability log.** Every strategy choice records the decision point, every strategy with its chance of being chosen, the one chosen and its chance (Thompson sampling's, integrated numerically; 1.0 for the at-risk intervention, which never explores), the time and the end of its outcome window (3 working days) — in `reward_events` (`options`, `propensity`, `window_end`) and as one line in HR's run trace ("Logged 23 choices with the chance each had of being picked…"). Logged so the policy can be evaluated offline later (inverse propensity scoring).
- **What it is, honestly.** A multi-armed bandit: it learns which strategy works on average. Learning per joiner type (contextual) is the next step.
- **Thompson sampling, in plain words.** For each strategy we keep its wins and losses. To choose, we draw a random "guess" of its success rate from a Beta distribution shaped by those counts — wide when there's little evidence, narrow when there's a lot — and pick the highest guess. A clear favourite wins almost every time; a strategy that might be better still gets tried now and then ("exploring"). The random numbers come from a fixed seed, so the same situation gets the same choice and the demo is stable. Every choice is recorded with why, and each proposal shows it: "Chose friendly tone: worked 80% across 30 past cases."
- **We don't experiment on joiners who need help.** Random exploration (Thompson sampling) is allowed only on low-stakes decisions: a reminder's send time and tone, and the welcome email's style. For the at-risk intervention the agents never explore at random: they always use the best strategy so far (today: a buddy check-in, 78% across 18 cases), and the proposal lists the alternatives with their success rates ("manager 1:1 40% (15 cases), refresher / mentor shadowing 30% (27 cases)") so a person can reject it and choose another. The choice is recorded as `best` rather than `thompson` (`EXPLORE` in `src/lib/learning.ts`). The small-sample rule still comes first.
- **The welcome email.** The pre-joining pack asks the learning which style to write (short or detailed; today's favourite is detailed), records the choice on the draft and scores it like the others: sent within 3 working days +1, later or still unsent −1, rewritten by a person −1.
- **Starting history.** The counts start from the *fictional earlier cohort (demo data)* (`src/data/pastStrategies.ts`), tuned so today's favourites are what the agents already do: the seeded proposals are unchanged.
- **The small-sample rule.** A strategy, or a "what worked" pattern, with fewer than 10 cases in either group is shown as **Early signal (small sample)** but never acted on: the agents use the default, and recommendations, map tips and checklists use only patterns with 10+ people in both groups.

## Briefs, skip-level prep, CEO cohort questions and the business overview

The same pattern everywhere: **rules build the content from the data; the AI only polishes or groups; code checks the AI's output; if the AI is off or fails a check, the rules version is shown** ("AI offline" or "Rules wording", with the reason). None of these run on the nightly reset.

- **Morning brief** (`src/lib/briefs.ts`, `server/briefs.ts`): joiners get "your 2 things today" (overdue first, then the soonest due); managers "decisions waiting" and "joiners who need you"; HR "the week in onboarding" (risks, bottlenecks, wins). The AI may reword each item; `checkPolish` keeps the polish only if it has the same items and every number and name in an item is from the rules item. One brief per person per day is saved; "Send to me (demo)" is logged as "Demo — not really sent".
- **Skip-level talking points** (Day 45): a one-page brief from the joiner's data (progress, KRAs, check results, survey themes, manager notes) and 4–5 questions on role and growth, polished under the same check. Only the skip-level manager (the manager's manager in a fictional org chart, `src/data/skipLevel.ts`) and HR can open it; the direct manager can't, and the joiner sees only "Your skip-level conversation is being prepared".
- **CEO cohort questions** (Week 4): joiners in the cohort ask anonymously; only the text (directory names replaced by "[name]"), the session and the day are stored, with no person and no activity-log row. HR, for the CEO, sees themes with counts. The AI may group them; `checkThemes` requires every question in exactly one theme and no person's name in a label, and the counts are always computed in code. Fallback: keyword grouping (seeded: Career growth 4, Product roadmap 3, Culture & ways of working 2).
- **Functional Business Overview**: the source document "How AceVector's business and products fit together" (fictional, in the documents store). The 2-minute summary is written by the AI on demand, kept only if its numbers are the document's and a second model passes it, else the document's own points; it's saved (`doc_summaries`, kept across resets). The knowledge check uses the existing pipeline (grounded questions, then a second-model review that drops unsupported ones, else the pre-written bank). Passing it verifies the joiner's activity.
- **HRMS connector**: no AI decides anything; it runs the add-joiner path, then the AI pre-joining pack (rules if offline) and a Coordinator run, whose proposals wait for a person.

## Agent team

**Six agents: rules decide, AI writes and explains** — a Coordinator plus five: Risk, Journey, Follow-up, Analyst and Helpdesk. Each is a small TypeScript module with its own rules; the rules find the facts and choose the proposal, and the LLM only writes and explains it (wording, summaries, triage drafts) (`src/lib/agents/`, `src/lib/agentRules.ts`). They talk **only through `agent_messages`** and their only output is a **proposal** in `nudges`. No agent writes tasks or feedback; plans change only when a person approves.

```mermaid
flowchart LR
  T["Triggers: Run agents now, nightly demo reset, survey submitted, new joiner added, plan change approved"]
  C["Coordinator"]
  R["Risk agent"]
  J["Journey agent"]
  N["Follow-up agent"]
  I["Analyst agent"]
  D["Helpdesk agent"]
  Q[("nudges table: approval queue")]
  H{"Person: manager or HR"}
  S["Sent · demo, not really sent"]
  P["Tasks updated, origin agent_plan_change"]
  T --> C
  C -->|"recompute health"| R
  C -->|"adaptive journey check"| J
  C -->|"late work, owners, tone"| N
  C -->|"themes and evidence"| I
  C -->|"anonymous questions to sort"| D
  R -->|"agent_messages"| C
  J -->|"agent_messages"| C
  N -->|"agent_messages"| C
  I -->|"agent_messages"| C
  D -->|"agent_messages"| C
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
| Helpdesk (`triage.ts`, `server/anon.ts`) | anonymous questions | Sorts each one (answer from the documents, send to HR, or hide); its decisions reach the board on the next run |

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
- **Partial grounding** (`src/lib/docs/grounding.ts`): a question with several parts ("Can I work from home in my first month, and how many sick days do I get?") is searched part by part. Each part the sources cover is answered with its citation; only an uncovered part gets "I don't know — ask {owner}" — and if the model leaves that line out, the server adds it.
- **HR-approved FAQ as a source:** answers HR wrote and approved for anonymous questions are searched with the documents and cited as **HR-approved FAQ** (a joiner's view shows only their department's and company-wide ones). A new FAQ answer changes the answer-cache key.
- **Guardrails** (`src/lib/assistant/run.ts`):
  - An answer that didn't check any data is replaced by the standard (rules) answer.
  - At most 4 tool rounds.
  - An empty or invalid reply (no text, or raw tool-call markup) is marked as a validation reject in the AI audit and retried **once** on the next model in the chain, then the rules answer.
  - The assistant is read-only: it never sends messages, approves anything or changes plans.
- **Provider** (`src/lib/server/llm.ts`):
  - `LLM_PROVIDER=groq|gemini|anthropic|none`, with a 15 s timeout and one retry (it waits for a short `retry-after` on rate limits).
  - The model comes from `LLM_MODEL`; if it's unset, Groq defaults to `openai/gpt-oss-120b`. Groq has retired `llama-3.3-70b-versatile`, which the brief names.
  - The `anthropic` adapter isn't wired yet; choosing it reports "AI offline".
- **AI offline**: no key, `none`, a timeout or any error gives the same answer from the rules (`src/lib/assistant/offline.ts`), with an "AI offline" badge and the reason on hover. The three required questions are tested on this path:
  - joiner: "What should I complete this week?"
  - manager: "Who needs attention?"
  - HR: "Where are the onboarding bottlenecks?"
- **Eval set** (`src/lib/assistant/evalSet.ts`, run by `eval.test.ts` offline, no model calls): 57 real questions (12–16 per role) with the facts a correct answer must contain, its citation, and whether it must say "I don't know" (or the role-worded refusal for someone outside the asker's scope). Retrieval eval (offline, no LLM): 96% (55/57), measured on 30 Dec 2026 — it checks retrieval, grounding and tool routing, not the model's wording; no live-model eval is recorded (it doesn't fit the free tier's daily quota — see TESTING.md). The two misses are paraphrases keyword retrieval can't bridge ("PF contribution", "IT helpdesk open"). See [TESTING.md](TESTING.md#ask-pravah-eval-set).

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
