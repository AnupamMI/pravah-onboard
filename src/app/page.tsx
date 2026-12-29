import { ArrowRight, BellRing, Building2, Calculator, ClipboardCheck, Filter, GitBranch, HeartPulse, Inbox, Lightbulb, LogOut, MapPin, PlayCircle, Route, ShieldCheck, Sparkles, UserCheck, UserPlus, UserRound, Users, Workflow, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { RevealOnScroll } from "@/components/Reveal";
import { ThemeToggle } from "@/components/ThemeToggle";

const REPO = "https://github.com/AnupamMI/pravah-onboard";
/** Walkthrough video — paste the URL here when it's ready; until then the link shows as "coming soon". */
const VIDEO_URL = "";
/** Automated checks in the repo (keep in step with `npm test`). */
const TEST_COUNT = 496;

const ROLES = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, label: "See it as a new joiner", who: "Sneha, Day 31" },
  { href: "/manager?as=emp_ananya", icon: Users, label: "…as a manager", who: "Ananya, HR Manager" },
  { href: "/hr?as=emp_meera", icon: Building2, label: "…as HR", who: "Meera, People Partner" },
];

const SCENARIOS = [
  { href: "/hr?as=emp_meera&tab=ai&type=messages#approvals", tint: "bg-bad-soft", title: "Missed POSH → escalation", body: "Sneha missed her POSH training. HR sees the escalation, ready to approve." },
  { href: "/manager?as=emp_ananya&type=plan-change#approvals", tint: "bg-warn-soft", title: "Negative Day-30 survey → buddy check-in", body: "Sneha rated her first month 2 of 5. Her manager approves a buddy check-in." },
  { href: "/hr?as=emp_meera&tab=people#add-joiner", tint: "bg-ok-soft", title: "New Product joiner → plan built", body: "Add a joiner in Product. Their 90-day plan is built in seconds." },
];

/** `art`: a small illustration on the right of the tile (public/landing/, decorative); without one the icon shows. */
const INSIDE: { href: string; icon: LucideIcon; art?: string; title: string; body: string }[] = [
  { href: "/joiner?as=emp_sneha#your-90-day-journey", icon: Route, art: "/landing/tile-journey.webp", title: "90-day journey", body: "Every step from before Day 1 to Day 90." },
  { href: "/hr?as=emp_meera&tab=ai#agents", icon: Inbox, art: "/landing/tile-ai.webp", title: "AI team + approvals", body: "AI helpers suggest reminders and changes. A person approves." },
  { href: "/joiner?as=emp_sneha#documents-and-learning", icon: ClipboardCheck, art: "/landing/tile-checks.webp", title: "Knowledge checks", body: "Short checks on what joiners read, with real workplace scenarios." },
  { href: "/hr?as=emp_meera&tab=people#exit-letters", icon: LogOut, art: "/landing/tile-exit.webp", title: "Leaving & letters", body: "Exit checklists and relieving letters anyone can verify." },
  { href: "/joiner?as=emp_aarav#relocation-kit", icon: MapPin, art: "/landing/tile-relocation.webp", title: "Relocation help", body: "Commute, housing and first-week tips for people who moved." },
  { href: "/joiner?as=emp_sneha#joiner-circle", icon: Users, art: "/landing/tile-circle.webp", title: "Joiner Circle", body: "New joiners meet, share commutes and ask each other." },
];

/** Hero hotspots: the dot sits on its spot (% of the 1344 × 756 illustration, so it stays aligned as the picture
 *  scales); the label runs to the `side` given, into open floor. */
const HOTSPOTS: { href: string; label: string; aria: string; x: number; y: number; side: "left" | "right" }[] = [
  { href: "/joiner?as=emp_sneha#your-90-day-journey", label: "90-day timeline", aria: "90-day timeline — open Sneha's 90-day journey", x: 73, y: 24, side: "right" },
  { href: "/hr/ai?as=emp_meera", label: "AI helper", aria: "AI helper — open the AI Control Room (HR)", x: 59.5, y: 40, side: "left" },
  { href: "/joiner?as=emp_sneha", label: "New joiner & buddy", aria: "New joiner and buddy — open Sneha's page", x: 59, y: 60, side: "left" },
  { href: "/manager?as=emp_ananya#approvals", label: "Manager & HR review", aria: "Manager and HR review — open the approval queue", x: 72, y: 73, side: "right" },
];
const HERO_ALT =
  "Illustration of an open-plan office: two colleagues reviewing a 90-day timeline on a wall screen, a small glowing AI helper on a desk, a new joiner and their buddy looking at a tablet, and a meeting pod.";

function HeroArt() {
  return (
    // A cream card with the ink border and offset shadow (the cream picture never clashes with a dark page).
    <div className="hero-art">
      <div className="relative">
        <Image
          src="/landing/office-hero.webp"
          alt={HERO_ALT}
          width={1344}
          height={756}
          sizes="(min-width: 1152px) 600px, (min-width: 1024px) 52vw, 100vw"
          // Eager (never lazy) but not preloaded: on phones the picture is below the fold, and a high-priority
          // preload there delayed the headline (the real LCP) by competing with the fonts and CSS.
          loading="eager"
          className="block h-auto w-full rounded-[10px]"
        />
        {/* Hidden on small phones, where four labels would cover the picture. */}
        <ul className="hidden sm:block" aria-label="Explore the picture">
          {HOTSPOTS.map((h) => (
            <li key={h.label} className="absolute" style={{ left: `${h.x}%`, top: `${h.y}%`, transform: h.side === "left" ? "translate(calc(-100% + 13px), -50%)" : "translate(-13px, -50%)" }}>
              <Link href={h.href} aria-label={h.aria} className={`hotspot ${h.side === "left" ? "flex-row-reverse pl-2.5 pr-1.5" : ""}`}>
                <span className="hotspot-dot" aria-hidden />
                {h.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: Calculator, title: "Rules calculate", body: "Progress, health and what's late come from clear rules." },
  { icon: Sparkles, title: "AI suggests", body: "The AI explains and drafts reminders or plan changes." },
  { icon: UserCheck, title: "A person approves", body: "Nothing is sent or changed until someone clicks approve." },
];

type Agent = { key: string; icon: LucideIcon; name: string; body: string; x: number; y: number };
// Positions (% of the diagram box) for the desktop diagram: Coordinator in the centre-left, the five agents around it.
const AGENTS: Agent[] = [
  { key: "journey", icon: Route, name: "Journey", body: "Builds each plan and suggests changes when someone struggles.", x: 10, y: 18 },
  { key: "risk", icon: HeartPulse, name: "Risk", body: "Checks each joiner's health and flags who needs support.", x: 10, y: 50 },
  { key: "nudge", icon: BellRing, name: "Follow-up", body: "Finds late work and drafts friendly reminders or escalations.", x: 10, y: 82 },
  { key: "insight", icon: Lightbulb, name: "Analyst", body: "Finds feedback themes with real quotes for HR.", x: 35, y: 12 },
  { key: "triage", icon: Filter, name: "Helpdesk", body: "Answers anonymous questions from documents, or passes them to HR.", x: 35, y: 88 },
];
const COORD = { x: 35, y: 50 };
const QUEUE = { x: 64, y: 50 };
const PERSON = { x: 89, y: 50 };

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
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-12 px-4 py-10 sm:px-6 lg:py-14">
      <RevealOnScroll selector="[data-reveal-target]" />
      <header>
        <div className="flex items-start justify-between gap-4">
          <p className="label">Pravah Onboard · 90-day onboarding</p>
          <ThemeToggle />
        </div>
        <div className="mt-3 grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] lg:gap-10">
        <div>
          <h1 className="max-w-4xl text-[34px] leading-[1.12] sm:text-[48px] lg:text-[40px]">
            A 90-day onboarding plan that keeps joiners, managers and HR <span className="hl">in sync</span> — AI suggests, people decide
          </h1>
          <p className="mt-4 max-w-2xl text-[19px] leading-[1.5] text-fg-2">Everyone sees the same plan. Nothing is sent without a person&apos;s click.</p>
          <div className="mt-6 flex flex-wrap items-stretch gap-3">
            {ROLES.map((r, i) => (
              <Link key={r.href} href={r.href} className={`${i === 0 ? "btn-primary" : "btn"} min-h-12 flex-col items-start gap-0 px-5 py-2 text-[17px]`}>
                <span className="flex items-center gap-2">
                  <r.icon className="h-4 w-4" aria-hidden /> {r.label}
                </span>
                <span className={`text-[13px] font-semibold ${i === 0 ? "" : "opacity-80"}`}>{r.who}</span>
              </Link>
            ))}
          </div>
          <section aria-labelledby="try-title" className="mt-8">
            <h2 id="try-title" className="text-[22px] leading-[28px] font-bold">Try it in 2 minutes</h2>
            <p className="mt-0.5 text-[15px] text-fg-2">Each one opens the exact page.</p>
            <ul className="mt-3 space-y-2.5">
              {SCENARIOS.map((x) => (
                <li key={x.href}>
                  <Link href={x.href} className={`card-link group flex items-center gap-3 rounded-[12px] border-2 border-edge px-4 py-2.5 ${x.tint}`} style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[16px] leading-[22px] font-bold">{x.title}</span>
                      <span className="block text-[14px] leading-[20px] text-fg-2">{x.body}</span>
                    </span>
                    <ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <HeroArt />
        </div>
      </header>

      <section aria-labelledby="inside-title" data-reveal-target>
        <h2 id="inside-title" className="text-[26px] leading-[32px] font-bold">What&apos;s inside</h2>
        <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {INSIDE.map((t) => (
            <li key={t.title}>
              <Link href={t.href} className="card card-link flex h-full items-start gap-4">
                {!t.art && (
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                    <t.icon className="h-5 w-5" strokeWidth={2.2} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-[18px] leading-[24px] font-bold">{t.title}</span>
                  <span className="mt-1 block text-[15px] leading-[1.5] text-fg-2">{t.body}</span>
                </span>
                {t.art && <Image src={t.art} alt="" width={400} height={400} sizes="80px" className="tile-art h-20 w-20 shrink-0 rounded-[10px]" />}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="how-title" data-reveal-target>
        <h2 id="how-title" className="text-[26px] leading-[32px] font-bold">How it works</h2>
        <ol className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
          {STEPS.map((st, i) => (
            <li key={st.title} className="flex items-start gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-edge bg-raised" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                <st.icon className="h-5 w-5" strokeWidth={2.2} />
              </span>
              <span>
                <span className="block text-[18px] leading-[24px] font-bold">
                  {i + 1}. {st.title}
                </span>
                <span className="mt-1 block text-[15px] leading-[1.5] text-fg-2">{st.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" aria-labelledby="agents-title" data-reveal-target>
        <h2 id="agents-title" className="text-[24px] leading-[30px] font-bold">Meet the AI team</h2>
        <p className="mt-1 max-w-3xl text-[16px] leading-[1.55] text-fg-2">Six small helpers. They only suggest — a person decides.</p>
        <AgentDiagram />
        <ul className="mt-8 grid grid-cols-1 gap-x-6 gap-y-3 border-t-2 border-line pt-5 sm:grid-cols-2 lg:grid-cols-3">
          <li className="text-[15px] leading-[1.5]">
            <b className="font-semibold">Coordinator</b>
            <span className="block text-fg-2">Starts the others when something changes, and keeps them within the rules.</span>
          </li>
          {AGENTS.map((a) => (
            <li key={a.key} className="text-[15px] leading-[1.5]">
              <b className="font-semibold">{a.name}</b>
              <span className="block text-fg-2">{a.body}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Why you can trust it" className="flex flex-wrap items-center gap-x-6 gap-y-3 border-y-2 border-line py-4 text-[16px] font-semibold" data-reveal-target>
        <span className="flex items-center gap-2">
          <Users className="h-[18px] w-[18px] text-accent-text" aria-hidden /> Fictional data
        </span>
        <span className="flex items-center gap-2">
          <UserCheck className="h-[18px] w-[18px] text-accent-text" aria-hidden /> Nothing sent without approval
        </span>
        <span className="flex items-center gap-2">
          <ShieldCheck className="h-[18px] w-[18px] text-accent-text" aria-hidden /> Privacy by design
        </span>
        <span className="flex items-center gap-2">
          <ClipboardCheck className="h-[18px] w-[18px] text-accent-text" aria-hidden /> {TEST_COUNT} automated checks
        </span>
      </section>

      <footer className="flex flex-wrap items-center gap-3">
        {VIDEO_URL ? (
          <a href={VIDEO_URL} className="btn min-h-11 px-4" target="_blank" rel="noreferrer">
            <PlayCircle className="h-4 w-4" aria-hidden /> Watch the walkthrough
          </a>
        ) : (
          <span className="btn min-h-11 cursor-default px-4 opacity-70" aria-disabled="true">
            <PlayCircle className="h-4 w-4" aria-hidden /> Walkthrough video — coming soon
          </span>
        )}
        <Link href="/demo" className="btn min-h-11 px-4">
          <UserPlus className="h-4 w-4" aria-hidden /> All demo people
        </Link>
        <a href={REPO} className="btn min-h-11 px-4" target="_blank" rel="noreferrer">
          <GitBranch className="h-4 w-4" aria-hidden /> View on GitHub
        </a>
        <p className="meta w-full">All people and data are fictional. There is no login — pick a person above. The date is set for the demo.</p>
        <p className="meta w-full">Illustrations generated with AI (Google Gemini)</p>
      </footer>
    </main>
  );
}
