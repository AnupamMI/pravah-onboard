// Every word on the landing page (src/app/page.tsx), kept short on purpose: the headline and each other line stay
// within 8 words, and the descriptions within 6 (4 for the AI helpers). The one exception is "What makes Pravah
// different", whose cards explain an idea in a sentence or two: at most 30 words a card. The limits are tested in
// plainLanguage.test.ts, so a longer line fails the build instead of creeping back in.

export const EYEBROW = "Pravah Onboard · 90-day onboarding";
export const HEADLINE = { before: "90-day onboarding, kept", highlight: "in sync" };
export const SUBLINE = "AI suggests. People decide. Everyone sees the same plan.";

export const ROLES_TITLE = "See it as";
export const START_TAG = "Start here";
export const ROLES = [
  { key: "joiner", href: "/joiner?as=emp_sneha", label: "New joiner", who: "Sneha · Day 31" },
  { key: "manager", href: "/manager?as=emp_ananya", label: "Manager", who: "Ananya · Manager" },
  { key: "hr", href: "/hr?as=emp_meera", label: "HR", who: "Meera · HR" },
] as const;

/** Hero hotspot chips: a short label, and one line that shows on hover / focus. */
export const HOTSPOT_COPY = {
  timeline: { label: "90-day timeline", more: "See Sneha's 90-day plan →", aria: "90-day timeline — see Sneha's 90-day plan" },
  ai: { label: "AI helper", more: "Open the AI Control Room →", aria: "AI helper — open the AI Control Room (HR)" },
  buddy: { label: "New joiner & buddy", more: "Open Sneha's page →", aria: "New joiner & buddy — open Sneha's page" },
  review: { label: "Manager & HR review", more: "Open the approval queue →", aria: "Manager & HR review — open the approval queue" },
} as const;

export const TRY_TITLE = "Try it in 2 minutes";
export const SCENARIOS = [
  { href: "/hr?as=emp_meera&type=messages&section=approvals", tint: "bg-bad-soft", title: "Missed POSH → escalation", body: "HR approves the follow-up" },
  { href: "/manager?as=emp_ananya&type=plan-change&section=approvals", tint: "bg-warn-soft", title: "Bad Day-30 survey → buddy check-in", body: "Manager approves a check-in" },
  { href: "/hr?as=emp_meera&section=add-joiner", tint: "bg-ok-soft", title: "New Product joiner → plan built", body: "A 90-day plan in seconds" },
  { href: "/hr?as=emp_meera&section=integrations", tint: "bg-accent-soft", title: "HRMS new hire → plan and AI pack", body: "One click; every step shown" },
] as const;

export const DIFF_TITLE = "What makes Pravah different";
/** The standout card: learning first. Its three numbers come from the live learning data (src/lib/server/landingStats.ts). */
export const LEARNS = {
  title: "Pravah learns",
  body: "Every result is a +1 or −1, so Pravah learns which nudges work, starting from joiners who onboarded well.",
  powersLabel: "Powers:",
  powers: [
    { key: "mentors", label: "Mentors for role shadowing", href: "/manager?as=emp_ananya&section=my-joiners" },
    { key: "recs", label: "Recommendations", href: "/joiner?as=emp_sneha#recommended-for-you" },
    { key: "golive", label: "Go-live readiness", href: "/manager?as=emp_ananya&section=my-joiners" },
    { key: "choices", label: "Agent choices", href: "/hr/ai?as=emp_meera#how-the-agents-learn" },
  ],
  note: "Demo history is synthetic (allowed by the brief); real outcomes update it live.",
  link: { label: "See how the agents learn →", href: "/hr/ai?as=emp_meera#how-the-agents-learn" },
} as const;
/** The three live numbers on the card, as small pills: a value and a short label. `title`: the longer meaning (hover
 *  and screen readers). The case count stays on the strategy's pill: a rate never shows without its evidence. */
export const learnStats = (s: { strategy: { label: string; rate: number; n: number }; pastJoiners: number; minCases: number }) => [
  { key: "strategy", value: `${s.strategy.rate}%`, caption: `${s.strategy.label} works (${s.strategy.n} cases)`, title: `${s.strategy.label[0].toUpperCase()}${s.strategy.label.slice(1)} works for ${s.strategy.rate}% of at-risk joiners (${s.strategy.n} cases)` },
  { key: "past", value: String(s.pastJoiners), caption: "past joiners", title: `${s.pastJoiners} past joiners to learn from` },
  { key: "guard", value: `${s.minCases}+`, caption: "cases before acting", title: `${s.minCases}+ cases before anything is acted on: small samples never are` },
];
/** The two cards under it. */
export const DIFF_CARDS = [
  { key: "proof", title: "A tick isn't proof", body: "Tasks count only with evidence: a check, scenarios, a sign-off.", link: { label: "See Sneha's POSH check →", href: "/joiner?as=emp_sneha#documents-and-learning" } },
  { key: "fix", title: "Spots problems early, a person approves", body: "Agents spot slips and draft the fix; Autopilot for low-risk steps.", link: { label: "Open the approval queue →", href: "/manager?as=emp_ananya&section=approvals" } },
] as const;
/** The loop: each result feeds the next calculation. */
export const FLOW_LABEL = "How it runs, in a loop";
export const FLOW = [
  { key: "rules", title: "Rules calculate" },
  { key: "ai", title: "AI explains and proposes" },
  { key: "person", title: "A person approves" },
  { key: "learn", title: "Pravah learns from the result" },
] as const;

export const INSIDE_TITLE = "What's inside";
/** `art`: a small illustration on the right of the tile (public/landing/); without one the icon shows. `alt`: what the
 *  illustration shows, for the newer tiles; the original six are decorative (alt=""). `group`: the order — the core
 *  books first (the ideas that make Pravah different — learning included — and the plan they run on), then the rest,
 *  all on one shelf with no divider. */
export const INSIDE = [
  { key: "journey", group: "core", href: "/joiner?as=emp_sneha#your-90-day-journey", art: "/landing/tile-journey.webp", title: "90-day journey", body: "Every step up to Day 90." },
  { key: "checks", group: "core", href: "/joiner?as=emp_sneha#documents-and-learning", art: "/landing/tile-checks.webp", title: "Knowledge checks", body: "Short quizzes with real workplace scenarios." },
  { key: "ai", group: "core", href: "/hr?as=emp_meera&section=agents", art: "/landing/tile-ai.webp", title: "AI team + approvals", body: "Low-risk on Autopilot; others need approval." },
  { key: "learn", group: "core", href: "/hr/ai?as=emp_meera#how-the-agents-learn", art: "/landing/agents-learn.webp", alt: "Illustration: a robot at a desk reading a rising chart", title: "Agents that learn", body: "Favour what works; people's feedback counts." },
  { key: "past", group: "core", href: "/hr?as=emp_meera&section=what-worked-for-past-joiners", art: "/landing/past-cohort.webp", alt: "Illustration: earlier joiners guiding a newcomer along a path", title: "Learns from past joiners", body: "What worked before, with sample sizes." },
  { key: "plan", group: "core", href: "/joiner?as=emp_sneha#your-first-90-days", art: "/landing/journey-map.webp", alt: "Illustration: a winding path up a hill to a flag", title: "AceVector's 90-day plan, made live", body: "Your 22-step plan as a map." },
  { key: "pack", group: "core", href: "/manager?as=emp_ananya&section=my-joiners", art: "/landing/prejoin-pack.webp", alt: "Illustration: a welcome letter and a checklist on a desk", title: "AI pre-joining pack", body: "Welcome email, brief, KRAs — manager approves." },
  { key: "hrms", group: "more", href: "/hr?as=emp_meera&section=integrations", art: "/landing/hrms-connect.webp", alt: "Illustration: two office buildings joined by a bridge", title: "Ready for any HRMS", body: "Receives new hires from any HRMS; adapters for Keka, Darwinbox, greytHR and BambooHR." },
  { key: "brief", group: "more", href: "/joiner?as=emp_sneha", art: "/landing/morning-brief.webp", alt: "Illustration: a coffee, a sunrise, a calendar and a phone", title: "Morning briefs", body: "Each person's day in one brief." },
  { key: "exit", group: "more", href: "/hr?as=emp_meera&section=exit-letters", art: "/landing/tile-exit.webp", title: "Leaving & letters", body: "Exit checklists and verifiable letters." },
  { key: "relocation", group: "more", href: "/joiner?as=emp_aarav#relocation-kit", art: "/landing/tile-relocation.webp", title: "Relocation help", body: "Commute, housing and first-week tips." },
  { key: "circle", group: "more", href: "/joiner?as=emp_sneha#joiner-circle", art: "/landing/tile-circle.webp", title: "Joiner Circle", body: "Joiners meet and help each other." },
] as const;

export const TEAM_TITLE = "Meet the AI team";
export const TEAM_SUB = "Six agents: rules decide, AI writes and explains.";
export const COORDINATOR = { name: "Coordinator", body: "Runs the other helpers." };
export const AGENT_COPY = {
  journey: { name: "Journey", body: "Builds and adapts plans." },
  risk: { name: "Risk", body: "Flags who needs support." },
  nudge: { name: "Follow-up", body: "Drafts reminders for delays." },
  insight: { name: "Analyst", body: "Finds themes in feedback." },
  triage: { name: "Helpdesk", body: "Answers anonymous questions." },
} as const;

export const TRUST = ["Fictional data", "Nothing sent without approval", "Privacy by design"] as const;
export const trustChecks = (n: number) => `${n} automated checks`;
export const trustEval = (r: { passed: number; total: number }) => `Retrieval eval (offline, no LLM): ${Math.round((r.passed / r.total) * 100)}% (${r.passed}/${r.total})`;

export const CREDIT = "Illustrations generated with AI (Google Gemini)";
