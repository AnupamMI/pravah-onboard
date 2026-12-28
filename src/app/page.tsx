import { ArrowRight, BellRing, Building2, CheckCircle2, Filter, GitBranch, HeartPulse, Inbox, Lightbulb, Route, ShieldCheck, UserCheck, UserRound, Users, Workflow, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { RevealOnScroll } from "@/components/Reveal";
import { ThemeToggle } from "@/components/ThemeToggle";

const REPO = "https://github.com/AnupamMI/pravah-onboard";

const STATS = [
  { n: "5", label: "joiners, Day 12 to Day 84" },
  { n: "3", label: "connected dashboards" },
  { n: "6", label: "agents" },
  { n: "0", label: "messages sent without approval" },
];

const VIEWS = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, title: "New joiner", who: "Sneha, Day 31", tint: "bg-ok-soft", body: "This week's tasks, the 90-day journey, a weekly pulse, and HR questions — anonymously if you like." },
  { href: "/manager?as=emp_ananya", icon: Users, title: "Hiring manager", who: "Ananya", tint: "bg-warn-soft", body: "Who needs you this week, what only you can do, 1:1 prompts, and the 90-day review pack." },
  { href: "/hr?as=emp_meera", icon: Building2, title: "HR", who: "Meera, People Partner", tint: "bg-accent-soft", body: "Org health, the agent team and its approval queue, content gaps, anonymous questions and AI usage." },
];

type Agent = { key: string; icon: LucideIcon; name: string; body: string; x: number; y: number };
// Positions (% of the diagram box) for the desktop diagram: Coordinator in the centre-left, the five agents around it.
const AGENTS: Agent[] = [
  { key: "journey", icon: Route, name: "Journey", body: "Picks the template and proposes plan changes when someone struggles.", x: 10, y: 18 },
  { key: "risk", icon: HeartPulse, name: "Risk", body: "Recomputes health from the rules and reports band changes.", x: 10, y: 50 },
  { key: "nudge", icon: BellRing, name: "Follow-up", body: "Finds late work, the right owner and tone; drafts reminders and escalations.", x: 10, y: 82 },
  { key: "insight", icon: Lightbulb, name: "Analyst", body: "Finds feedback themes with real quotes for HR.", x: 35, y: 12 },
  { key: "triage", icon: Filter, name: "Helpdesk", body: "Sorts anonymous questions: answered from documents, sent to HR with a draft, merged or held.", x: 35, y: 88 },
];
const COORD = { x: 35, y: 50 };
const QUEUE = { x: 64, y: 50 };
const PERSON = { x: 89, y: 50 };

const GUARDRAILS = [
  "Rules decide every number — progress, health, overdue. The LLM only explains, summarises and drafts.",
  "Every score shows the signals behind it (“Why?”).",
  "Agents only propose. Messages and plan changes need a human approval click.",
  "Anything simulated (sending email/Slack) is labelled SIMULATED.",
  "No LLM key or a failed call → every feature still works, with an “AI offline” badge.",
];

function Node({ icon: Icon, name, tint, className = "", style }: { icon: LucideIcon; name: string; tint: string; className?: string; style?: React.CSSProperties }) {
  return (
    <div className={`flex items-center gap-2 whitespace-nowrap rounded-[10px] border-2 border-edge px-3 py-2 font-display text-[15px] leading-5 font-bold text-fg ${className}`} style={{ background: tint, boxShadow: "3px 3px 0 var(--shadow-ink)", ...style }}>
      <Icon className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden />
      {name}
    </div>
  );
}

function AgentDiagram() {
  const at = (p: { x: number; y: number }): React.CSSProperties => ({ position: "absolute", left: `${p.x}%`, top: `${p.y}%`, transform: "translate(-50%, -50%)" });
  return (
    <>
      {/* ≥ md: a hub diagram with ink connectors (SVG lines keep a constant width at any size). */}
      <div className="relative mt-6 hidden h-[340px] md:block" role="img" aria-label="The Coordinator runs the Journey, Risk, Follow-up, Analyst and Helpdesk agents; their only output is a proposal in the approval queue, which a person decides.">
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {AGENTS.map((a) => (
            <line key={a.key} x1={a.x} y1={a.y} x2={COORD.x} y2={COORD.y} stroke="var(--connector)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          ))}
          <line x1={COORD.x} y1={COORD.y} x2={PERSON.x} y2={PERSON.y} stroke="var(--connector)" strokeWidth={2} strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
        </svg>
        {AGENTS.map((a) => (
          <Node key={a.key} icon={a.icon} name={a.name} tint={`var(--agent-${a.key}-soft)`} style={at(a)} />
        ))}
        <Node icon={Workflow} name="Coordinator" tint="var(--raised)" className="px-4 py-3 text-[17px]" style={at(COORD)} />
        <span className="absolute rounded-[6px] bg-surface px-1.5 text-[13px] font-semibold text-fg-2" style={{ ...at({ x: 50, y: 50 }), transform: "translate(-50%, calc(-50% - 20px))" }}>
          proposals only
        </span>
        <Node icon={Inbox} name="Approval queue" tint="var(--warn-soft)" style={at(QUEUE)} />
        <Node icon={UserCheck} name="A person decides" tint="var(--accent-soft)" style={at(PERSON)} />
      </div>
      {/* < md: the same flow, stacked. */}
      <div className="mt-5 flex flex-col items-center md:hidden" aria-hidden>
        <Node icon={Workflow} name="Coordinator" tint="var(--raised)" />
        <span className="h-4 w-0.5 bg-[var(--connector)]" />
        <div className="grid w-full grid-cols-2 gap-2.5 rounded-[12px] border-2 border-dashed border-[var(--connector)] p-2.5">
          {AGENTS.map((a) => (
            <Node key={a.key} icon={a.icon} name={a.name} tint={`var(--agent-${a.key}-soft)`} className="justify-center" />
          ))}
        </div>
        <span className="h-4 w-0.5 bg-[var(--connector)]" />
        <span className="text-[13px] font-semibold text-fg-2">proposals only</span>
        <span className="h-4 w-0.5 bg-[var(--connector)]" />
        <Node icon={Inbox} name="Approval queue" tint="var(--warn-soft)" />
        <span className="h-4 w-0.5 bg-[var(--connector)]" />
        <Node icon={UserCheck} name="A person decides" tint="var(--accent-soft)" />
      </div>
    </>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-10 px-4 py-10 sm:px-6 lg:py-14">
      <RevealOnScroll selector="[data-reveal-target]" />
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="label">Pravah Onboard · AI-native 90-day onboarding for AceVector</p>
          <h1 className="mt-3 max-w-3xl text-[40px] leading-[1.08] sm:text-[56px]">
            The 90-day onboarding that stays <span className="hl">on track</span>
          </h1>
          <p className="mt-4 max-w-2xl text-[19px] leading-[1.5] text-fg-2">
            One live plan for joiner, manager and HR. <b className="font-semibold text-fg">Rules decide, agents propose, people approve.</b>
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href="/demo" className="btn-primary min-h-12 px-6 text-[17px]">
              Open live demo <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <a href={REPO} className="btn min-h-12 px-5" target="_blank" rel="noreferrer">
              <GitBranch className="h-4 w-4" aria-hidden /> View on GitHub
            </a>
          </div>
        </div>
        <ThemeToggle />
      </header>

      <section aria-label="In numbers" className="card grid grid-cols-2 gap-0 p-0 sm:p-0 lg:grid-cols-4">
        {STATS.map((s, i) => (
          <div key={s.label} className={`flex flex-col gap-1.5 p-5 sm:p-6 ${i % 2 ? "border-l-2 border-line" : ""} ${i > 1 ? "border-t-2 border-line lg:border-t-0" : ""} ${i === 2 ? "lg:border-l-2" : ""}`}>
            <span className="num text-[44px] leading-none sm:text-[52px]">{s.n}</span>
            <span className="meta">{s.label}</span>
          </div>
        ))}
      </section>

      <section aria-label="Three dashboards" className="grid grid-cols-1 gap-6 md:grid-cols-3" data-reveal-target>
        {VIEWS.map((v) => (
          <Link key={v.href} href={v.href} className={`card card-link group flex flex-col ${v.tint}`}>
            <span className="grid h-14 w-14 place-items-center rounded-[12px] border-2 border-edge bg-raised text-fg" style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }} aria-hidden>
              <v.icon className="h-7 w-7" strokeWidth={2.2} />
            </span>
            <h2 className="mt-5 text-[22px] leading-[28px] font-bold">{v.title}</h2>
            <p className="mt-0.5 text-[14px] font-semibold text-fg-2">as {v.who}</p>
            <p className="mt-2 flex-1 text-[16px] leading-[1.55] text-fg-2">{v.body}</p>
            <span className="btn btn-sm mt-5 self-start">
              Open <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        ))}
      </section>

      <section className="card" aria-labelledby="agents-title" data-reveal-target>
        <h2 id="agents-title" className="text-[24px] leading-[30px] font-bold">The agent team</h2>
        <p className="mt-1 max-w-3xl text-[16px] leading-[1.55] text-fg-2">Small TypeScript modules that talk only through logged messages. Their only output is a proposal in the approval queue — a person decides.</p>
        <AgentDiagram />
        <ul className="mt-8 grid grid-cols-1 gap-x-6 gap-y-3 border-t-2 border-line pt-5 sm:grid-cols-2 lg:grid-cols-3">
          <li className="text-[15px] leading-[1.5]">
            <b className="font-semibold">Coordinator</b>
            <span className="block text-fg-2">Runs on a click, the time slider, a survey or a new joiner. Enforces the guards.</span>
          </li>
          {AGENTS.map((a) => (
            <li key={a.key} className="text-[15px] leading-[1.5]">
              <b className="font-semibold">{a.name}</b>
              <span className="block text-fg-2">{a.body}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="guardrails-title" data-reveal-target>
        <h2 id="guardrails-title" className="flex items-center gap-2 text-[24px] leading-[30px] font-bold">
          <ShieldCheck className="h-6 w-6 text-accent-text" aria-hidden /> AI guardrails
        </h2>
        <ul className="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
          {GUARDRAILS.map((g) => (
            <li key={g} className="flex gap-2.5 text-[16px] leading-[1.55]">
              <CheckCircle2 className="mt-1 h-[18px] w-[18px] shrink-0 text-ok" aria-hidden />
              {g}
            </li>
          ))}
        </ul>
      </section>

      <p className="meta">All people and data are fictional. The role switcher is a demo identity — there is no login. The date is simulated (time slider in HR).</p>
    </main>
  );
}
