import { ArrowRight, BellRing, Building2, CheckCircle2, GitBranch, HeartPulse, Lightbulb, Route, ShieldCheck, UserRound, Users, Workflow } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";

const REPO = "https://github.com/AnupamMI/pravah-onboard";

const VIEWS = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, title: "New Joiner", body: "My 90-day journey, this week's tasks, progress, surveys and documents." },
  { href: "/manager?as=emp_ananya", icon: Users, title: "Hiring Manager", body: "Who needs me, my four responsibilities per joiner, what's late, the approval queue." },
  { href: "/hr?as=emp_meera", icon: Building2, title: "HR", body: "Org health, employee × phase matrix, agent board, approvals, new joiners, templates." },
];

const AGENTS = [
  { icon: Workflow, name: "Coordinator", body: "Runs on a click, the time slider, a survey or a new joiner. Enforces the guards." },
  { icon: HeartPulse, name: "Risk", body: "Recomputes health from the rules and reports band changes." },
  { icon: Route, name: "Journey", body: "Picks the template and proposes plan changes when someone struggles." },
  { icon: BellRing, name: "Nudge", body: "Finds late work, the right owner and tone; drafts reminders and escalations." },
  { icon: Lightbulb, name: "Insight", body: "Finds feedback themes with real quotes for HR." },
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
          <h1 className="mt-2 text-[36px] leading-[40px] font-bold sm:text-[44px] sm:leading-[48px]">Pravah Onboard</h1>
          <p className="mt-3 max-w-2xl text-[17px] leading-7 text-fg-2">
            New joiners get lost in week one, managers forget the four things only they can do, and HR finds out at Day 90. Pravah Onboard puts joiner, manager and HR on one live plan — and an agent team that spots trouble early and proposes what to do. <b className="font-semibold text-fg">Rules decide, agents propose, people approve.</b>
          </p>
        </div>
        <ThemeToggle />
      </header>

      <div className="flex flex-wrap gap-3">
        <Link href="/demo" className="btn-primary">
          Open live demo <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <Link href="/joiner?as=emp_sneha" className="btn">Joiner</Link>
        <Link href="/manager?as=emp_ananya" className="btn">Manager</Link>
        <Link href="/hr?as=emp_meera" className="btn">HR</Link>
        <a href={REPO} className="btn" target="_blank" rel="noreferrer">
          <GitBranch className="h-4 w-4" aria-hidden /> GitHub
        </a>
      </div>

      <section aria-label="Three dashboards" className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {VIEWS.map((v) => (
          <Link key={v.href} href={v.href} className="card group flex flex-col transition-transform duration-100 hover:-translate-x-px hover:-translate-y-px">
            <span className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
              <v.icon className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <h2 className="mt-4 text-[19px] leading-[26px] font-semibold">{v.title}</h2>
            <p className="meta mt-1 flex-1">{v.body}</p>
            <span className="mt-4 inline-flex items-center gap-1 font-semibold text-accent-text">
              Open <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="card lg:col-span-3" aria-label="Agent team">
          <h2 className="text-xl font-bold">The agent team</h2>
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
          <h2 className="flex items-center gap-2 text-xl font-bold">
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
