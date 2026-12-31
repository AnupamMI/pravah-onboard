import { ArrowRight, BellRing, Building2, Calculator, ClipboardCheck, Filter, GitBranch, HeartPulse, Inbox, Lightbulb, PlayCircle, Route, ShieldCheck, Sparkles, UserCheck, UserPlus, UserRound, Users, Workflow, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Fragment } from "react";
import { Bookshelf } from "@/components/Bookshelf";
import { INSIDE_ICON } from "@/components/insideIcons";
import { RevealOnScroll } from "@/components/Reveal";
import { ThemeToggle } from "@/components/ThemeToggle";
// Imported (not a /landing/ URL string) so the URL carries a content hash: a re-cropped picture is never served stale.
import officeHero from "../../public/landing/office-hero.webp";
import { AGENT_COPY, COORDINATOR, CREDIT, EYEBROW, HEADLINE, HOTSPOT_COPY, HOW_TITLE, IDEAS, IDEAS_TITLE, INSIDE, INSIDE_TITLE, MORE_LABEL, ROLES, ROLES_TITLE, SCENARIOS, START_TAG, STEPS, SUBLINE, TEAM_SUB, TEAM_TITLE, TRUST, TRY_TITLE, trustChecks, trustEval } from "@/lib/landingCopy";
import { EVAL_RESULT } from "@/lib/assistant/evalResult";

const REPO = "https://github.com/AnupamMI/pravah-onboard";
/** Walkthrough video (Google Drive). Empty string shows a disabled "coming soon" button instead. */
const VIDEO_URL = "https://drive.google.com/file/d/1M6-Q6b62rWxkBMWsFDtiNWt-pqh1b_0c/view?usp=sharing";
/** Automated checks in the repo (keep in step with `npm test`). */
const TEST_COUNT = 1064;

// The words live in src/lib/landingCopy.ts (their length limits are tested); this file maps them to icons and layout.
const ROLE_ICON: Record<(typeof ROLES)[number]["key"], LucideIcon> = { joiner: UserRound, manager: Users, hr: Building2 };
const STEP_ICON: Record<(typeof STEPS)[number]["key"], LucideIcon> = { rules: Calculator, ai: Sparkles, person: UserCheck };
const IDEA_ICON: Record<(typeof IDEAS)[number]["key"], LucideIcon> = { proof: ClipboardCheck, why: HeartPulse, approve: UserCheck };

/** Hero hotspots: chips that sit NEXT TO their object, a short tail pointing at it. (x, y) is the tail's tip, in % of
 *  the 905 × 732 illustration (the office, cropped from the original 1344 × 756 at x 439, y 24), so it stays aligned
 *  as the picture scales; `side` is where the chip sits relative to that point. */
const HOTSPOTS: { key: keyof typeof HOTSPOT_COPY; href: string; x: number; y: number; side: "left" | "right" }[] = [
  { key: "timeline", href: "/joiner?as=emp_sneha#your-90-day-journey", x: 67.5, y: 19, side: "right" },
  { key: "ai", href: "/hr/ai?as=emp_meera", x: 37.5, y: 36, side: "left" },
  { key: "buddy", href: "/joiner?as=emp_sneha", x: 35.5, y: 58, side: "left" },
  { key: "review", href: "/manager?as=emp_ananya&section=approvals", x: 70.5, y: 62, side: "right" },
];
const HERO_ALT =
  "Illustration of an open-plan office: two colleagues reviewing a 90-day timeline on a wall screen, a small glowing AI helper on a desk, a new joiner and their buddy looking at a tablet, and a meeting pod.";

function HeroArt() {
  return (
    // The illustration fills a card with the ink border and offset shadow, edge to edge (so the cream picture never
    // clashes with a dark page, and in light mode its slightly different cream doesn't show as a stray edge).
    <div className="hero-art">
      <div className="relative">
        <Image
          src={officeHero}
          alt={HERO_ALT}
          sizes="(min-width: 1536px) 810px, (min-width: 1280px) 660px, (min-width: 1024px) 54vw, 100vw"
          // Eager (never lazy) but not preloaded: on phones the picture is below the fold, and a high-priority
          // preload there delayed the headline (the real LCP) by competing with the fonts and CSS.
          loading="eager"
          className="block h-auto w-full"
        />
        {/* Hidden on small phones, where four labels would cover the picture. */}
        <ul className="hidden sm:block" aria-label="Explore the picture">
          {HOTSPOTS.map((h) => {
            const c = HOTSPOT_COPY[h.key];
            return (
              <li key={h.key} className="absolute" style={{ left: `${h.x}%`, top: `${h.y}%`, transform: h.side === "left" ? "translate(calc(-100% - 9px), -50%)" : "translate(9px, -50%)" }}>
                <Link href={h.href} aria-label={c.aria} className="hotspot" data-side={h.side}>
                  {c.label}
                  {/* One short line under the chip on hover / focus (absolutely placed: nothing moves). */}
                  <span className="hotspot-more" aria-hidden>
                    {c.more}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

type Agent = { key: string; icon: LucideIcon; name: string; body: string; x: number; y: number };
// Positions (% of the diagram box) for the desktop diagram: Coordinator in the centre-left, the other five of the six agents around it.
const AGENTS: Agent[] = [
  { key: "journey", icon: Route, ...AGENT_COPY.journey, x: 10, y: 18 },
  { key: "risk", icon: HeartPulse, ...AGENT_COPY.risk, x: 10, y: 50 },
  { key: "nudge", icon: BellRing, ...AGENT_COPY.nudge, x: 10, y: 82 },
  { key: "insight", icon: Lightbulb, ...AGENT_COPY.insight, x: 35, y: 12 },
  { key: "triage", icon: Filter, ...AGENT_COPY.triage, x: 35, y: 88 },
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
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-12 px-4 py-10 sm:px-6 lg:py-12 xl:max-w-7xl 2xl:max-w-[1560px]">
      <RevealOnScroll selector="[data-reveal-target]" />
      {/* Desktop: text ~45%, the illustration ~55% and top-aligned with the eyebrow. Phones: text first, then the picture. */}
      <header className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] lg:gap-10 2xl:gap-12">
        <div>
          <div className="flex items-start justify-between gap-4">
            <p className="label">{EYEBROW}</p>
            <ThemeToggle />
          </div>
          <h1 className="mt-4 text-[40px] leading-[1.08] sm:text-[52px] 2xl:text-[60px]">
            {HEADLINE.before} <span className="hl">{HEADLINE.highlight}</span>
          </h1>
          <p className="mt-4 text-[18px] leading-[1.5] text-fg-2 2xl:text-[20px]">{SUBLINE}</p>
          <section aria-labelledby="roles-title" className="mt-6">
            <h2 id="roles-title" className="label">{ROLES_TITLE}</h2>
            {/* Three equal cards, one style; teal only on hover / focus, and a small "Start here" tag on the first. */}
            <ul className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {ROLES.map((r, i) => {
                const Icon = ROLE_ICON[r.key];
                return (
                  <li key={r.href} className="flex">
                    <Link href={r.href} className="role-card group">
                      <span className="flex items-center justify-between gap-2">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border-2 border-current" aria-hidden>
                          <Icon className="h-4 w-4" strokeWidth={2.2} />
                        </span>
                        {i === 0 && <span className="role-tag">{START_TAG}</span>}
                      </span>
                      <span className="mt-2 block text-[17px] leading-[22px] font-bold">{r.label}</span>
                      <span className="block text-[14px] leading-[20px]">{r.who}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
          <section aria-labelledby="try-title" className="mt-8">
            <h2 id="try-title" className="text-[22px] leading-[28px] font-bold">{TRY_TITLE}</h2>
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
      </header>

      {/* The story first: the three ideas everything else serves. */}
      <section aria-labelledby="ideas-title" data-ideas>
        <h2 id="ideas-title" className="text-[26px] leading-[32px] font-bold">{IDEAS_TITLE}</h2>
        <ol className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {IDEAS.map((idea, i) => {
            const Icon = IDEA_ICON[idea.key];
            return (
              <li key={idea.key} className="flex">
                <Link href={idea.href} className="card card-link flex w-full items-start gap-3" data-idea={idea.key}>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                    <Icon className="h-5 w-5" strokeWidth={2.2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[18px] leading-[24px] font-bold">
                      {i + 1}. {idea.title}
                    </span>
                    <span className="mt-1 block text-[15px] leading-[1.5] text-fg-2">{idea.body}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="inside-title" data-reveal-target>
        <h2 id="inside-title" className="text-[26px] leading-[32px] font-bold">{INSIDE_TITLE}</h2>
        {/* The 12 items as a 3D bookshelf (a swipeable row of covers on phones). With reduced motion, the card grid
            below instead — chosen by CSS, so there's no jump and no flash either way. */}
        <Bookshelf />
        <ul className="inside-grid mt-4 hidden grid-cols-1 gap-4 motion-reduce:grid sm:grid-cols-2 lg:grid-cols-3" data-inside-grid>
          {INSIDE.map((t, i) => {
            const Icon = INSIDE_ICON[t.key];
            const moreStart = t.group === "more" && INSIDE[i - 1]?.group === "core";
            const art: string | undefined = t.art;
            // The newer tiles describe their illustration; the original six are decorative.
            const alt: string = "alt" in t ? t.alt : "";
            return (
              <Fragment key={t.title}>
                {moreStart && (
                  <li className="col-span-full mt-2" data-inside-more>
                    <h3 className="label">{MORE_LABEL}</h3>
                  </li>
                )}
              <li>
                <Link href={t.href} className="card card-link flex h-full items-center gap-4">
                  {!art && (
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                      <Icon className="h-5 w-5" strokeWidth={2.2} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[18px] leading-[24px] font-bold">{t.title}</span>
                    <span className="mt-1 block text-[15px] leading-[1.5] text-fg-2">{t.body}</span>
                  </span>
                  {art && <Image src={art} alt={alt} width={400} height={400} sizes="80px" className="tile-art h-20 w-20 shrink-0 rounded-[10px]" />}
                </Link>
              </li>
              </Fragment>
            );
          })}
        </ul>
      </section>

      <section className="card" aria-labelledby="how-title" data-reveal-target>
        <h2 id="how-title" className="text-[26px] leading-[32px] font-bold">{HOW_TITLE}</h2>
        <ol className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
          {STEPS.map((st, i) => {
            const Icon = STEP_ICON[st.key];
            return (
              <li key={st.title} className="flex items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-edge bg-raised" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                  <Icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <span>
                  <span className="block text-[18px] leading-[24px] font-bold">
                    {i + 1}. {st.title}
                  </span>
                  <span className="mt-1 block text-[15px] leading-[1.5] text-fg-2">{st.body}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="card" aria-labelledby="agents-title" data-reveal-target>
        <h2 id="agents-title" className="text-[24px] leading-[30px] font-bold">{TEAM_TITLE}</h2>
        <p className="mt-1 text-[16px] leading-[1.55] text-fg-2">{TEAM_SUB}</p>
        <AgentDiagram />
        <ul className="mt-8 grid grid-cols-1 gap-x-6 gap-y-3 border-t-2 border-line pt-5 sm:grid-cols-2 lg:grid-cols-3">
          {[COORDINATOR, ...AGENTS].map((a) => (
            <li key={a.name} className="text-[15px] leading-[1.5]">
              <b className="font-semibold">{a.name}</b>
              <span className="block text-fg-2">{a.body}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Why you can trust it" className="flex flex-wrap items-center gap-x-6 gap-y-3 border-y-2 border-line py-4 text-[16px] font-semibold" data-reveal-target>
        {[
          { icon: Users, text: TRUST[0] },
          { icon: UserCheck, text: TRUST[1] },
          { icon: ShieldCheck, text: TRUST[2] },
          { icon: ClipboardCheck, text: trustChecks(TEST_COUNT) },
          { icon: Sparkles, text: trustEval(EVAL_RESULT) },
        ].map(({ icon: Icon, text }) => (
          <span key={text} className="flex items-center gap-2">
            <Icon className="h-[18px] w-[18px] text-accent-text" aria-hidden /> {text}
          </span>
        ))}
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
        <p className="meta w-full">{CREDIT}</p>
      </footer>
    </main>
  );
}
