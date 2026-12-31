// Every word on the landing page (src/app/page.tsx), kept short on purpose: the headline and each other line stay
// within 8 words, and the descriptions within 6 (4 for the AI helpers). The limits are tested in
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

export const INSIDE_TITLE = "What's inside";
/** `art`: a small illustration on the right of the tile (public/landing/); without one the icon shows. `alt`: what the
 *  illustration shows, for the newer tiles; the original six are decorative (alt=""). */
export const INSIDE = [
  { key: "journey", href: "/joiner?as=emp_sneha#your-90-day-journey", art: "/landing/tile-journey.webp", title: "90-day journey", body: "Every step up to Day 90." },
  { key: "ai", href: "/hr?as=emp_meera&section=agents", art: "/landing/tile-ai.webp", title: "AI team + approvals", body: "Low-risk on Autopilot; others need approval." },
  { key: "checks", href: "/joiner?as=emp_sneha#documents-and-learning", art: "/landing/tile-checks.webp", title: "Knowledge checks", body: "Short quizzes with real workplace scenarios." },
  { key: "exit", href: "/hr?as=emp_meera&section=exit-letters", art: "/landing/tile-exit.webp", title: "Leaving & letters", body: "Exit checklists and verifiable letters." },
  { key: "relocation", href: "/joiner?as=emp_aarav#relocation-kit", art: "/landing/tile-relocation.webp", title: "Relocation help", body: "Commute, housing and first-week tips." },
  { key: "circle", href: "/joiner?as=emp_sneha#joiner-circle", art: "/landing/tile-circle.webp", title: "Joiner Circle", body: "Joiners meet and help each other." },
  { key: "plan", href: "/joiner?as=emp_sneha#your-first-90-days", art: "/landing/journey-map.webp", alt: "Illustration: a winding path up a hill to a flag", title: "AceVector's 90-day plan, made live", body: "Your 22-step plan as a map." },
  { key: "pack", href: "/manager?as=emp_ananya&section=my-joiners", art: "/landing/prejoin-pack.webp", alt: "Illustration: a welcome letter and a checklist on a desk", title: "AI pre-joining pack", body: "Welcome email, brief, KRAs — manager approves." },
  { key: "past", href: "/hr?as=emp_meera&section=what-worked-for-past-joiners", art: "/landing/past-cohort.webp", alt: "Illustration: earlier joiners guiding a newcomer along a path", title: "Learns from past joiners", body: "What worked before, with sample sizes." },
  { key: "learn", href: "/hr/ai?as=emp_meera#how-the-agents-learn", art: "/landing/agents-learn.webp", alt: "Illustration: a robot at a desk reading a rising chart", title: "Agents that learn", body: "Favour what works; rejections count too." },
  { key: "hrms", href: "/hr?as=emp_meera&section=integrations", art: "/landing/hrms-connect.webp", alt: "Illustration: two office buildings joined by a bridge", title: "Plugs into any HRMS", body: "Keka, Darwinbox, greytHR, BambooHR: auto set-up." },
  { key: "brief", href: "/joiner?as=emp_sneha", art: "/landing/morning-brief.webp", alt: "Illustration: a coffee, a sunrise, a calendar and a phone", title: "Morning briefs", body: "Each person's day in one brief." },
] as const;

export const HOW_TITLE = "How it works";
export const STEPS = [
  { key: "rules", title: "Rules calculate", body: "Clear rules set progress and health." },
  { key: "ai", title: "AI suggests", body: "AI explains and drafts reminders." },
  { key: "person", title: "A person approves", body: "Nothing happens until someone approves." },
] as const;

export const TEAM_TITLE = "Meet the AI team";
export const TEAM_SUB = "Six helpers. They suggest — a person decides.";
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
export const trustEval = (r: { passed: number; total: number }) => `Assistant eval: ${Math.round((r.passed / r.total) * 100)}% (${r.passed} of ${r.total})`;

export const CREDIT = "Illustrations generated with AI (Google Gemini)";
