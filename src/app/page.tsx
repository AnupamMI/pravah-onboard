import { ArrowRight, BellRing, Building2, CheckCircle2, Filter, GitBranch, HeartPulse, Lightbulb, Route, ShieldCheck, UserRound, Users, Workflow } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";

const REPO = "https://github.com/AnupamMI/pravah-onboard";

const VIEWS = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, title: "New joiner", who: "Sneha, Day 31", body: "This week's tasks, the 90-day journey, a weekly pulse, and HR questions — anonymously if you like." },
  { href: "/manager?as=emp_ananya", icon: Users, title: "Hiring manager", who: "Ananya", body: "Who needs you this week, what only you can do, 1:1 prompts, and the 90-day review pack." },
  { href: "/hr?as=emp_meera", icon: Building2, title: "HR", who: "Meera, People Partner", body: "Org health, the agent team and its approval queue, content gaps, anonymous questions and AI usage." },
];

const AGENTS = [
  { icon: Workflow, name: "Coordinator", body: "Runs on a click, the time slider, a survey or a new joiner. Enforces the guards." },
  { icon: HeartPulse, name: "Risk", body: "Recomputes health from the rules and reports band changes." },
  { icon: Route, name: "Journey", body: "Picks the template and proposes plan changes when someone struggles." },
  { icon: BellRing, name: "Nudge", body: "Finds late work, the right owner and tone; drafts reminders and escalations." },
  { icon: Lightbulb, name: "Insight", body: "Finds feedback themes with real quotes for HR." },
  { icon: Filter, name: "Triage", body: "Sorts anonymous questions: answered from documents, sent to HR with a draft, merged or held." },
];

const GUARDRAILS = [
  "Rules decide every number — progress, health, overdue. The LLM only explains, summarises and drafts.",
  "Every score shows the signals behind it (“Why?”).",
  "Agents only propose. Messages and plan changes need a human approval click.",
  "Anything simulated (sending email/Slack) is labelled SIMULATED.",
  "No LLM key or a failed call → every feature still works, with an “AI offline” badge.",
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6 lg:py-12">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="label">AceVector · AI-native 90-day onboarding</p>
          <h1 className="mt-2 text-[36px] leading-[42px] font-bold sm:text-[48px] sm:leading-[54px]">Pravah Onboard</h1>
          <p className="mt-3 max-w-2xl text-[19px] leading-[28px] text-fg-2">
            One live 90-day plan for joiner, manager and HR. <b className="font-semibold text-fg">Rules decide, agents propose, people approve.</b>
          </p>
        </div>
        <ThemeToggle />
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/demo" className="btn-primary px-5 text-[16px]">
          Open live demo <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <a href={REPO} className="btn" target="_blank" rel="noreferrer">
          <GitBranch className="h-4 w-4" aria-hidden /> GitHub
        </a>
        <span className="meta">Three dashboards side by side, live — or open one below.</span>
      </div>

      <section aria-label="Three dashboards" className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {VIEWS.map((v) => (
          <Link key={v.href} href={v.href} className="card group flex flex-col transition-transform duration-100 hover:-translate-x-px hover:-translate-y-px">
            <span className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
              <v.icon className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <h2 className="mt-4 text-[19px] leading-[26px] font-semibold">{v.title}</h2>
            <p className="label mt-0.5 normal-case tracking-normal">as {v.who}</p>
            <p className="meta mt-2 flex-1">{v.body}</p>
            <span className="mt-4 inline-flex items-center gap-1 font-semibold text-accent-text">
              Open <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="card lg:col-span-3" aria-label="Agent team">
          <h2 className="text-[19px] leading-[26px] font-semibold">The agent team</h2>
          <p className="meta mt-1">Small TypeScript modules that talk only through logged messages. Their only output is a proposal in the approval queue.</p>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {AGENTS.map((a) => (
              <li key={a.name} className="flex gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border-2 border-edge bg-raised" aria-hidden>
                  <a.icon className="h-4 w-4" strokeWidth={2.4} />
                </span>
                <span>
                  <b className="font-semibold">{a.name}</b>
                  <span className="block text-[14px] leading-5 text-fg-2">{a.body}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card lg:col-span-2" aria-label="AI guardrails">
          <h2 className="flex items-center gap-2 text-[19px] leading-[26px] font-semibold">
            <ShieldCheck className="h-5 w-5 text-accent-text" aria-hidden /> AI guardrails
          </h2>
          <ul className="mt-4 space-y-2.5">
            {GUARDRAILS.map((g) => (
              <li key={g} className="flex gap-2 text-[14px] leading-5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden />
                {g}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <p className="meta">All people and data are fictional. The role switcher is a demo identity — there is no login. The date is simulated (time slider in HR).</p>
    </main>
  );
}
