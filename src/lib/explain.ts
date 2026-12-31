// Plain-English explainers behind every "ⓘ" button: what it means, how it's calculated, what to do.
// Numbers quoted here come from the same constants the rules use, so the text can't drift.
import { EXPECT } from "./expectations";
import { EXIT } from "./exits";
import { PACED } from "./paced";
import { RECOMMEND } from "./recommend";
import { POD } from "./pods";
import { AGENT_RULES } from "./agentRules";
import { ANON } from "./anon";
import { HEALTH } from "./health";
import { RULES } from "./rules";
import { AI_LIMITS } from "./aiUsage";
import { DOC_QUALITY } from "./docQuality";
import { PULSE } from "./pulse";
import { REVIEW } from "./review";
import { TRIAGE } from "./triage";
import { VERIFY } from "./verification";

export interface Explainer {
  title: string;
  what: string;
  how: string;
  todo?: string;
}

export const EXPLAIN = {
  progress: {
    title: "Progress",
    what: "How much of the 90-day plan is done.",
    how: `Completed tasks count 1; in-progress and awaiting-verification tasks count ${RULES.IN_PROGRESS_CREDIT}. Divided by all tasks in the plan, including ones not due yet.`,
    todo: "Compare it with “expected by today”: a big gap matters more than the number itself.",
  },
  expected: {
    title: "Expected by today",
    what: "The share of the plan that is due on or before today.",
    how: "Tasks with a due date ≤ today ÷ all tasks. It rises as the calendar moves, whether or not work gets done.",
  },
  health: {
    title: "Health score",
    what: "An early-warning indicator (0–100), not a performance judgement.",
    how: `Starts at 100. Points come off for: being behind schedule, overdue mandatory/compliance tasks (more the later they are), other overdue tasks, a low survey rating, a missing manager note after Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}, and a milestone in the next ${HEALTH.MILESTONE_LOOKAHEAD_DAYS} days that hasn't started. A mandatory item marked done without its evidence (self-reported) counts ${VERIFY.SELF_REPORTED_MANDATORY_WEIGHT} in the schedule check. A knowledge check passed in under ${VERIFY.FAST_PASS_SECONDS} s shows as a flag for managers and HR — never points. Scores never go below ${HEALTH.FLOOR}; if the floor applies, “Why?” shows it as its own line. ${HEALTH.ON_TRACK_MIN}+ = On track, ${HEALTH.WATCH_MIN}–${HEALTH.ON_TRACK_MIN - 1} = Watch, below ${HEALTH.WATCH_MIN} = Needs support.`,
    todo: "Open “Why?” to see each signal and its points, then fix the biggest one first.",
  },
  overdue: {
    title: "Overdue",
    what: "Tasks that are not completed and whose due date has passed.",
    how: "Status ≠ completed and due date < today. Mandatory and compliance tasks are flagged separately because they carry legal or safety weight.",
    todo: `Compliance tasks overdue more than ${RULES.COMPLIANCE_ESCALATION_DAYS} days should go to HR.`,
  },
  overdue_trend: {
    title: "Overdue trend",
    what: "How many tasks were overdue on each of the last 14 days.",
    how: "For each day: tasks due before that day and not completed by then.",
    todo: "A rising line means work is piling up faster than it's cleared.",
  },
  due_this_week: {
    title: "Due this week",
    what: "Open tasks that fall due in the next 7 days and are not late yet.",
    how: "Status ≠ completed, due date between today and today + 7. Late tasks are counted under Overdue instead, so no task is counted twice.",
    todo: "Start with the earliest due date; open “This week” for details.",
  },
  outcomes: {
    title: "By Day 90 outcomes",
    what: "The four goals of the AceVector plan: know the business, know your people, own your role, be ready to make an impact.",
    how: "Each bar is the progress of the activities tagged with that outcome. Hover a bar to see which activities feed it.",
  },
  this_week: {
    title: "This week",
    what: "Everything that starts or is due in the next 7 days, plus anything already late.",
    how: "Sorted by urgency: overdue mandatory first, then most days late, then by due date.",
    todo: "Open a task to see what to expect and update its status.",
  },
  journey: {
    title: "Journey timeline",
    what: "Your whole plan on one page: pre-joining, Day 1–30 and Day 30–90.",
    how: "Each bar spans the activity's window. Colour shows status; the teal line is today.",
  },
  surveys: {
    title: "Check-ins & surveys",
    what: "Four short checkpoints: a Week-1 check-in (Days 5–10), the Day-30 survey (with the expectation questions again), a Day-60 survey (Days 60–65) and the Day-90 survey.",
    how: "Day-30 and Day-90 open with their plan tasks (Day 31 / 91). Week-1 and Day-60 have fixed windows and aren't plan tasks, so they don't change your progress. Day-30 / Day-90 ratings feed the health score.",
  },
  expectations: {
    title: "Expectation check",
    what: "What the joiner expects (before Day 0, and again at Day 30) compared with the manager's success measures: aligned, partly aligned or gap.",
    how: `The rules decide the status: the share of success-measure terms the expectations mention (${Math.round(EXPECT.ALIGNED_MIN * 100)}%+ aligned, ${Math.round(EXPECT.PARTLY_MIN * 100)}%+ partly), and a Day-30 “how close is the role” of ${EXPECT.ROLE_MATCH_GAP_MAX}/5 or less is a gap. A gap costs ${EXPECT.GAP_POINTS} health points and the Journey agent proposes a 1:1 conversation. The AI only words the summary; its quotes must appear in the answers.`,
  },
  pods: {
    title: "Onboarding pods",
    what: `Two or three joiners who started the same week (within ${POD.WINDOW_DAYS} days), preferably from different departments, who learn together.`,
    how: "Cooperative, never competitive: no leaderboards, rankings or individual comparisons, and HR sees pod-level completion only. A milestone counts when every member has finished a phase. Opting out is private. HR can move people between pods.",
  },
  paced: {
    title: "Today's 15 minutes",
    what: `A short list of what to read today, about ${PACED.DAILY_MINUTES} minutes, released by journey day instead of everything at once.`,
    how: `An item is released on the start date of the activity that links it; most urgent first, up to ${PACED.MAX_ITEMS} items. Reading time is words ÷ ${PACED.WPM} wpm. Each document opens with a 2-minute summary (AI, from the document only, cached per version; or the first paragraphs).`,
  },
  recommended: {
    title: "Recommended for you",
    what: `Up to ${RECOMMEND.MAX_ITEMS} things to read or do next, each with the reason it was picked.`,
    how: `Rules, in this order: a failed or retried knowledge check → a refresher on the document sections behind the missed questions; a pulse or Day-30/90 survey of ${RECOMMEND.LOW_SCORE}/5 or less (last ${RECOMMEND.SIGNAL_DAYS} days) that mentions a topic → that topic's document, or a chat with your buddy if you said "Not really" to having someone to ask; otherwise the next learning item for your plan and journey day. The AI may only reword the reason (same numbers, checked); if it is offline you see the rules wording. Your manager sees the same reasons.`,
  },
  documents: {
    title: "Documents & learning",
    what: "Joining guides, policies and your department's learning path.",
    how: "Searches titles and full text. “For:” shows which of your activities link to each document.",
  },
  attention: {
    title: "Who needs attention",
    what: "Joiners who aren't on track, or who have one big warning signal.",
    how: "Chosen by the health rules, worst first. The actions are picked from the top two signals. The one-line insight on top is phrased by AI from those same signals (labelled “AI insight”), or written by the rules when AI is offline (labelled “Rules”).",
    todo: "Do the first action this week. The list updates live as things get done.",
  },
  responsibilities: {
    title: "My responsibilities",
    what: "The four things only the manager can do: goal setting (KRA), buddy coordination, role shadowing, feedback.",
    how: `Each row is the matching task in the joiner's plan; feedback is due by Day ${HEALTH.MANAGER_FEEDBACK_DUE_DAY}.`,
    todo: "One click moves a task to its next step: Start → Mark done.",
  },
  meetings: {
    title: "Meetings",
    what: "First-90-day meetings: the HR session, buddy lunch, 1:1s and the Day-30, 60 and 90 check-ins — with who, when and where.",
    how: "A manager, buddy or HR can postpone one: the Follow-up agent drafts the new time and a notice to each attendee, and nothing changes until someone approves it. A meeting whose day passed without “Done” is proposed again the same way. “Add to calendar” downloads a real .ics file.",
  },
  pending: {
    title: "Pending & overdue",
    what: "Open tasks due in the next 7 days or already late, grouped by joiner.",
    how: "Top 3 most urgent per joiner; “Show all” lists the rest.",
  },
  phase_matrix: {
    title: "Phase-wise completion",
    what: "How far each joiner is through each phase: pre-joining, onboarding (Day 1–30), post-onboarding (Day 30–90).",
    how: "Same formula as progress, per phase. Deeper teal = more complete. A brick-red outline means something in that phase is overdue.",
  },
  dept_trends: {
    title: "Department trends",
    what: "Where onboarding work stands in each department.",
    how: "All tasks of the department's joiners, split by status, as a share of 100%.",
  },
  survey_score: {
    title: "Survey score",
    what: "Average rating of all submitted Day-30 and Day-90 surveys (1–5).",
    how: "Simple mean. Any rating of 2 or below is highlighted under Feedback & survey insights.",
  },
  bands: {
    title: "Health bands",
    what: "How many joiners are On track, Watch or Needs support.",
    how: `From the health score: ${HEALTH.ON_TRACK_MIN}+ On track, ${HEALTH.WATCH_MIN}–${HEALTH.ON_TRACK_MIN - 1} Watch, below ${HEALTH.WATCH_MIN} Needs support.`,
  },
  time_slider: {
    title: "Time slider",
    what: "A demo control that previews another “today” — in your browser only. Everyone else keeps seeing the demo date.",
    how: "The server recomputes due, overdue, health and survey windows for the previewed date. Work already done stays done — only the calendar moves. Write actions are off while previewing.",
    todo: "Follow Sneha and jump to Day 8 vs Day 31 to see the early-warning signals appear. Go back to today to approve, complete or run the agents.",
  },
  ai_summary: {
    title: "Summary & interventions",
    what: "A short read-out of the org and the top three things HR could do.",
    how: "Themes and evidence quotes are picked by rules from the real feedback. When the AI is on, the Analyst agent words the summary and next steps from those themes (labelled “Analyst agent”). Otherwise you see the standard wording (“Standard draft”).",
    todo: "Turn an intervention into action from the approval queue — nothing is sent automatically.",
  },
  people: {
    title: "Your people",
    what: "The people you'll work with in your first 90 days and what to ask each of them.",
    how: "From your record: your manager, your buddy and your HR partner. IT is a helpdesk queue.",
  },
  recent_feedback: {
    title: "Recent feedback",
    what: "The latest notes and surveys about your joiners.",
    how: "Newest first. Survey ratings feed the health score; low ratings (≤ 2) also trigger the adaptive journey.",
  },
  activity: {
    title: "Activity",
    what: "What changed on your joiners' plans: task updates, checks, feedback, approvals, and agent runs that looked at them.",
    how: "Newest first. You only get events about your own joiners — the server leaves everything else out. Moving the date back hides later events.",
  },
  activityHr: {
    title: "Activity",
    what: "Every write in the app: task updates, feedback, approvals, agent runs, date moves.",
    how: "Newest first; each write adds a row that is never edited. Joiners and managers get only the events about their own plans. Moving the date back hides later events.",
  },
  activityJoiner: {
    title: "Activity",
    what: "What's happened on your plan: tasks you finished, knowledge checks, surveys and changes your manager or HR approved.",
    how: "Newest first. Only events about your own plan are shown — nobody else's.",
  },
  exits: {
    title: "Leaving or not joining",
    what: "Records that a joiner won't join, or is leaving during the first 90 days.",
    how: "One atomic change: open onboarding tasks close as “Not needed” (kept read-only, left out of progress and overdue) and, for “Leaving”, exit tasks are added with owners and dates counted back from the last working day. The Follow-up agent then proposes the follow-ups (cancel IT requests, tell the buddy and manager, release the pod seat) — each waits for a person's approval and every message is simulated.",
    todo: "“Resignation withdrawn” puts the plan back exactly as it was.",
  },
  relocation: {
    title: "Relocation kit",
    what: "For joiners who are relocating, or joining from outside Delhi NCR: areas near the Gurugram office, typical rents, the nearest metro, Google Maps directions and a side-by-side compare.",
    how: "A curated guide by HR — verify before booking. Map links open Google Maps. When live maps are switched on, commute times and stations come from Google Maps (credited, not stored). Your answers are only seen by you; the Journey agent may propose a call with your buddy about accommodation, which your manager approves.",
  },
  arrival_patterns: {
    title: "Arrival support",
    what: "Departments where joiners in weeks 1–4 were offered settling-in help.",
    how: "Check-in times are demo data (in real life they come from the HR system, e.g. Keka) — no GPS, no location tracking. The rule: late on 3 or more of the last 5 workdays in the first 4 weeks AND relocated recently or a commute of an hour or more → Follow-up drafts a supportive buddy check-in for approval. Never a warning or a penalty, no ranking, no names here; a department is shown only with 3 or more joiners in weeks 1–4.",
  },
  early_exits: {
    title: "Early exits (first 90 days)",
    what: "How many people didn't join or left during onboarding, by department and reason.",
    how: `Counts of exits a person recorded — nothing is predicted and no one has an attrition-risk score. Reasons are shown only for groups of ${EXIT.MIN_GROUP} or more exits, so no single person's reason can be read off the table.`,
  },
  add_joiner: {
    title: "Add new joiner",
    what: "Creates a joiner and their whole 90-day plan in one step.",
    how: `The Journey agent picks the most specific template (designation > department > default) and creates every activity as a task with its owner (manager, buddy, HR, IT queue) and due date from the joining date. Pre-joining work already past due is fitted into the days left. Then the Coordinator runs for this joiner: ${AGENT_RULES.PREJOIN_DAYS} days or fewer before Day 1, open readiness tasks become reminders to IT, the manager and HR.`,
    todo: "Add someone joining in 3 days, then watch the agent board and the approval queue. “Remove demo joiner” undoes it.",
  },
  templates: {
    title: "Journey templates",
    what: "The plans the Journey agent can pick from.",
    how: "Each template is a row with match rules (department, designation or designation contains) plus activity rows with a phase, owner role and day offsets from the joining date.",
    todo: "To change a journey, edit its activity rows — no code change needed.",
  },
  verification: {
    title: "Evidence-based completion",
    what: "Some activities need proof, not a tick: a knowledge check, a confirmation from your buddy or manager, or HR's approval. Completed tasks show “Verified” or “Self-reported”.",
    how: `Reading activities: open the linked documents (the task moves to In progress), then pass a knowledge check written only from those documents — ${VERIFY.QUIZ_PASS_PCT}% to pass, ${VERIFY.QUIZ_ACK_PASS_PCT}% plus an acknowledgement for POSH, PII and other compliance. Retries are unlimited, with fresh questions. Meetings (buddy lunch, skip-level, manager calls): the joiner marks them done, the buddy or manager confirms. KRA: the manager marks it done after the goals conversation, the joiner confirms. Joining documents: HR approves. Self-reported mandatory items count half in the health score.`,
    todo: "Managers and buddies: confirm in “Waiting for your confirmation”. HR: check “Evidence & knowledge checks” for anything flagged.",
  },
  agents: {
    title: "Agent board",
    what: "A live log of the onboarding agents: a Coordinator plus Journey, Follow-up, Risk and Analyst agents that talk only through these messages.",
    how: `Runs on “Run agents now”, every night after the demo reset, after a survey and after a plan change is approved. Rules pick the facts; the AI only words drafts and summaries (one call per run). Max ${AGENT_RULES.MAX_MESSAGES} messages per run; every run is logged.`,
    todo: "Agents only propose — check the approval queue next to it.",
  },
  approvals: {
    title: "Approval queue",
    what: "Everything the agents propose: reminders, escalations to HR and plan changes. Nothing happens until a person approves it.",
    how: `One open proposal per joiner + task + reason; re-runs refresh it instead of duplicating. Escalation when a mandatory/compliance item is more than ${AGENT_RULES.ESCALATION_DAYS} days late. Plan change when the Day-30 survey is ≤ ${AGENT_RULES.ADAPT_SURVEY_MAX} or a mandatory item is more than ${AGENT_RULES.ADAPT_MANDATORY_DAYS} days late. Approve → “Sent · demo” (no real email or Slack) or the plan change is applied.`,
    todo: "Read “If you approve:”, open “Why?” if you want the evidence, edit the wording if needed, then approve or choose “Not now”. Approving waits 10 s so you can undo.",
  },
  feedback_insights: {
    title: "Feedback & survey insights",
    what: "What joiners, managers and buddies are saying.",
    how: "Low ratings (≤ 2) are pulled to the top with the quote as evidence.",
  },
  readiness: {
    title: "Your first day",
    what: "Everything for Day 1 before you start: when and where, who meets you, what to bring, the schedule and what's left to do.",
    how: "Built from your own plan (pre-joining tasks, buddy lunch, KRA meeting). “Add to calendar” makes an .ics file in your browser — nothing is sent anywhere.",
  },
  pulse: {
    title: "Weekly pulse",
    what: "One tap a week: how was your week, and (optionally) what blocked you.",
    how: `Low pulse (${PULSE.LOW_MAX}/5 or less) ${PULSE.LOW_WEEKS} weeks running is a health signal: at most Watch (at least ${PULSE.MIN_POINTS} points). “Not really” to having someone to ask for help ${PULSE.NO_HELP_WEEKS} weeks running is a belonging signal (${PULSE.BELONGING_POINTS} points). The blocker text goes to the Analyst agent as data, never as instructions. Not anonymous: the manager and People Partner see it.`,
  },
  review_pack: {
    title: "90-day review pack",
    what: `A one-page pack for the review, from ${REVIEW.WINDOW_DAYS} days before Day ${REVIEW.DAY}: completion by phase, verified vs self-reported, knowledge checks, feedback with quotes, pulse trend, health history and open items.`,
    how: "Every number comes from the rules. The AI summary (strengths, watch-outs with evidence, 3 talking points) only words what's in the pack — check it before use. If the AI is busy, you get the same summary in standard wording.",
  },
  content_gaps: {
    title: "Content gaps",
    what: "Where the documents may be letting joiners down: knowledge-check questions most people miss, and anonymous questions that keep coming up.",
    how: `A question is flagged when at least ${DOC_QUALITY.MIN_ANSWERS} answers exist and ${DOC_QUALITY.MIN_MISS_PCT}%+ are wrong (unanswered counts as wrong). The suggested fix is one AI sentence (cached) or a rules suggestion. It points at the document, not at people.`,
  },
  question_insights: {
    title: "Question insights",
    what: "What joiners ask anonymously, by topic — including the questions the documents answered on their own.",
    how: `Topics come from keywords (rules). Counts include merged “Me too”s. The Helpdesk agent sorts every question first: rules (too short, under ${TRIAGE.MIN_WORDS} words, vague, spam, abuse, duplicates, document answers), then one small-model call for what's left.`,
  },
  ai_usage: {
    title: "AI usage",
    what: "How much the LLM is used today, and how much the rules and the cache save.",
    how: `Rules run first; only what they can't decide reaches the model. Cached answers (${AI_LIMITS.ANSWER_TTL_HOURS} h) make no call. Limits: ${AI_LIMITS.ASSISTANT_PER_USER} assistant questions per person a day, ${AI_LIMITS.ANON_PER_BROWSER} anonymous questions per browser a day, and a global daily budget — past it, everything falls back to rules with “AI offline — daily limit”.`,
  },
  ai_audit: {
    title: "AI audit",
    what: "Today's AI activity: calls against the budget, the cache, replies the checks rejected, fallbacks and how long calls take.",
    how: "Every LLM call, cache hit, validation reject and fallback writes one row, from one place in the code (the provider wrapper). Rules still decide every number; the AI only words things. Real calendar day (UTC). p50 / p95: half / 95% of today's model calls finished within this time.",
  },
  ai_calls: {
    title: "Recent AI calls",
    what: "The latest calls, newest first, with model, prompt version, time, tokens and outcome.",
    how: "Previews are at most 300 characters with emails, phone numbers and PAN/Aadhaar-like numbers masked. Anonymous questions keep only their first 120 characters. Who asked is a role (joiner, manager, HR, system), never a person; anonymous questions and agent work have no person at all.",
  },
  agent_trace: {
    title: "Agent run trace",
    what: "One agent run, step by step: each agent's board lines and the LLM calls in between, in order.",
    how: "The run id links the board lines and the LLM calls (drafts by the Follow-up agent, the Analyst agent's summary). Times are offsets from the start of the run.",
  },
  anon_questions: {
    title: "Ask HR anything, anonymously",
    what: "A question box with no name attached. The documents answer first; anything they don't cover goes to HR, whose public reply joins the FAQ every joiner can browse.",
    how: `Stored: the question, the day it was asked (no time), a status, HR's reply, and your department only if ${ANON.MIN_DEPT_GROUP}+ joiners share it. Never sent with the question or stored: your name, id, email, account or browser tab. Like any web request it reaches the server with your network address; the app uses that only for a spam limit (hashed with a daily random key, kept in memory, never stored). Questions about harassment, abuse, threats or self-harm are not stored: you get the Internal Committee route and support contacts instead.`,
    todo: "Nothing is published until HR replies; HR can also hide a question.",
  },
  recurring_questions: {
    title: "Recurring questions",
    what: "Anonymous questions that keep coming up, grouped by meaning.",
    how: `Questions with mostly the same words are grouped — by rules, not the AI. A group needs ${ANON.RECURRING_MIN}+ questions. “Possible document gap” means most of the group wasn't answered by the documents; the named document is the closest match, named only when it covers at least half of the question's topic words — otherwise “no document covers this”. The Analyst agent's summary includes the top groups.`,
    todo: "Answer the top question once in the FAQ, and add it to the named document.",
  },
  reading_gate: {
    title: "Reading before the check",
    what: "The knowledge check unlocks once every linked document has been read.",
    how: `Per document: scroll to the end, and spend at least its reading time — words at ${VERIFY.READ_WPM} words per minute, between ${VERIFY.READ_MIN_S} s and ${VERIFY.READ_MAX_S / 60} min. Reading time adds up across visits. The check itself: ${VERIFY.QUIZ_TIME_S / 60} minutes, questions and options shuffled, fresh questions on every try; at 0 it submits what you answered.`,
    todo: "Take your time with the document — the check is short.",
  },
  integrity: {
    title: "Integrity signals",
    what: "Context for a knowledge-check result: leaving the tab, pasting into the reflection box, finishing in under 30 s.",
    how: "Recorded, never used to block a pass or to change a score. People switch tabs for good reasons. A manager's 1:1 conversation is the real check — see “Ask in your next 1:1”. No webcam, screen recording or keystroke logging.",
  },
  one_on_one: {
    title: "Ask in your next 1:1",
    what: "Three short questions from the document, after your joiner passes a knowledge check.",
    how: "Written by the AI from the document (checked, and kept until the document changes), or from a standard template when the AI is offline. Ticking “Discussed” adds a signal to the task's evidence; it's never required.",
  },
  scale_demo: {
    title: "Demo scale",
    what: "About 200 made-up joiners in 8 departments, to show how Pravah looks at a bigger company.",
    how: "Generated in your browser from a fixed seed — not real people, not stored, and not used by the AI agents or the AI Control Room. Switch back with “Brief data”.",
  },
  prejoin_docs: {
    title: "Documents for joining",
    what: "ID proof, PAN, address proof, education and bank details for each joiner.",
    how: "Only the status is kept here, never the files. Tick “Checked original” after you've seen the original in person.",
  },
  policy_acks: {
    title: "Missing acknowledgements",
    what: "Who hasn't accepted the latest version of each policy yet.",
    how: "The first version is accepted by passing its knowledge check. When you publish a new version, everyone is asked again.",
  },
  circle_moderation: {
    title: "Joiner Circle moderation",
    what: "Posts the Helpdesk agent held or sent to HR, posts people reported, and the latest posts.",
    how: "Nothing is hidden automatically — hiding a post needs your click.",
  },
} satisfies Record<string, Explainer>;

export type ExplainKey = keyof typeof EXPLAIN;
