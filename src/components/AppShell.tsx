"use client";
import * as Popover from "@radix-ui/react-popover";
import { ArrowRight, BadgeCheck, BellRing, CalendarDays, Check, ChevronDown, Radio, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { TOAST_MS, useData, type Toast } from "@/lib/client/data";
import { dashboardFor, useEmbed } from "@/lib/client/identity";
import { buildControlRoom } from "@/lib/controlRoom";
import { DEMO_TODAY } from "@/data/constants";
import { formatDate } from "@/lib/dates";
import { PREVIEW_NOTE } from "@/lib/preview";
import type { Employee, Snapshot } from "@/lib/types";
import { useLocalRunInFlight } from "@/lib/client/runInFlight";
import { AssistantButton } from "./AssistantButton";
import { MotionRoot } from "./Motion";
import { QueueBadge } from "./QueueBadge";
import { ThemeToggle } from "./ThemeToggle";
import { GuidedTour, restartTour, SectionNav, SectionNavPlaceholder } from "./PageNav";
import { HrNav, JoinerNav, ManagerNav } from "./HrNav";
import { RevealOnScroll } from "./Reveal";
import { QuizHost } from "./Verification";

const NAV = [
  { href: "/joiner", label: "New Joiner" },
  { href: "/manager", label: "Manager" },
  { href: "/hr", label: "HR" },
  { href: "/demo", label: "Live demo" },
];
const AI_ROOM = "/hr/ai";
/** /hr/ai belongs to "AI Control Room", not to "HR". */
const isActive = (pathname: string, href: string) =>
  href === AI_ROOM ? pathname === AI_ROOM || pathname.startsWith(`${AI_ROOM}/`) : (pathname === href || pathname.startsWith(`${href}/`)) && !(href === "/hr" && pathname.startsWith(AI_ROOM));
const navCls = (on: boolean) => `rounded-[8px] border-2 px-2 py-1 text-sm font-semibold transition-colors ${on ? "border-edge bg-accent-soft text-fg" : "border-transparent text-fg-2 hover:text-fg"}`;
/** Same width as <main>, so the logo, the "On this page" rail and the page content share one left edge. */
const CONTAINER = "max-w-7xl xl:max-w-[1480px]";
/** Page grid: the left column (section rail, or HR's wider sidebar) + the main column. Loading and loaded use the same. */
const PAGE_GRID = "xl:grid xl:grid-cols-[11.5rem_minmax(0,1fr)] xl:gap-6";
/** HR and manager pages: the wider sidebar (groups + sections) + the main column. */
const SIDEBAR_GRID = "xl:grid xl:grid-cols-[14rem_minmax(0,1fr)] xl:gap-8";

/** plain: no section menu and no tour (single-purpose pages such as the 90-day review pack). */
export function AppShell({ me, children, plain = false, loading }: { me: Employee | null; children: React.ReactNode; plain?: boolean; /** Page-shaped skeleton while the data loads. */ loading?: React.ReactNode }) {
  const { snap, error, sync } = useData();
  const embed = useEmbed();
  const pathname = usePathname();
  // The demo-scale view has no section chips, so its loading state doesn't reserve a row for them (no jump).
  const dataParam = useSearchParams().get("data");
  const noChips = pathname === "/hr" && dataParam === "scale";
  // HR (brief data), manager / buddy and joiner: one left sidebar with the groups and their sections instead of the
  // "On this page" rail.
  const sideNav = pathname === "/hr" && !noChips ? "hr" : pathname === "/manager" ? "manager" : pathname === "/joiner" ? "joiner" : null;
  const Side = sideNav === "manager" ? ManagerNav : sideNav === "joiner" ? JoinerNav : HrNav;
  // Header height → --header-h, so the sticky section menu and anchor scrolling sit just below it.
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--header-h", `${el.offsetHeight}px`);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pageKey = `${pathname}|${me?.id ?? ""}`;

  return (
    <MotionRoot>
    <div className="flex min-h-screen flex-col">
      <header ref={headerRef} className="no-print sticky top-0 z-30 border-b-2 border-edge bg-surface">
        <div className={`mx-auto flex flex-wrap items-center gap-x-4 gap-y-2 ${embed ? "max-w-7xl px-3 py-2" : `${CONTAINER} px-4 py-3 sm:px-6`}`}>
          {/* In /demo panes the logo and theme toggle live in the demo header (panes follow its theme). */}
          <Link href="/" className={`items-center gap-2 font-semibold tracking-tight ${embed ? "hidden" : "flex"}`}>
            <span className="grid h-8 w-8 place-items-center rounded-[8px] border-2 border-edge bg-accent font-display text-base font-bold text-accent-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>P</span>
            <span className="font-display text-lg font-bold">Pravah Onboard</span>
          </Link>
          {!embed && (
            <nav className="hidden items-center gap-0.5 md:flex">
              {NAV.map((n) => (
                <span key={n.href} className="contents">
                  <Link href={n.href} aria-current={isActive(pathname, n.href) ? "page" : undefined} className={navCls(isActive(pathname, n.href))}>
                    {n.label}
                  </Link>
                  {/* HR only (an /hr page always resolves to an HR person, so it's known before the data loads). */}
                  {n.href === "/hr" && (me ? me.role === "hr" : pathname.startsWith("/hr")) && <AiRoomLink snap={snap} me={me} active={isActive(pathname, AI_ROOM)} />}
                </span>
              ))}
            </nav>
          )}
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            <LivePulse />
            {snap && me && <QueueBadge snap={snap} me={me} />}
            {snap && <DateChip today={snap.today} preview={snap.preview ?? null} me={me} />}
            {snap && me && (snap.auth === "session" ? <SignOut me={me} /> : <RoleSwitcher me={me} people={snap.employees} />)}
            {/* Before the data: keep the queue badge, date chip and person switcher's space, so the header (and the
                page under it) doesn't grow when they appear. */}
            {!snap && !embed && (
              <>
                {pathname !== "/joiner" && <span className="skeleton h-6 w-[50px] rounded-full sm:w-[132px]" aria-hidden />}
                <span className="skeleton h-6 w-[81px] rounded-full" aria-hidden />
                <span className="skeleton h-10 w-[168px] rounded-[8px]" aria-hidden />
              </>
            )}
            {!embed && <ThemeToggle />}
          </div>
        </div>
      </header>

      <main className={`mx-auto w-full flex-1 px-4 pt-8 pb-28 sm:px-6 ${embed ? "max-w-7xl" : "max-w-7xl xl:max-w-[1480px]"}`}>
        {error && <div className="card mb-6 bg-bad-soft font-medium" role="alert">Couldn&apos;t load data: {error}</div>}
        {snap?.preview && me && <PreviewBanner today={snap.today} clock={snap.preview.clock} me={me} />}
        {!snap ? (
          plain ? (
            (loading ?? <LoadingSkeleton />)
          ) : embed ? (
            // /demo panes: the "Sections" bar is there while loading too (no jump when the page arrives).
            <>
              {sideNav && <Side snap={null} me={me} compact />}
              {loading ?? <LoadingSkeleton />}
            </>
          ) : (
            // Same grid as the loaded page: the left column + the full-width main column. HR's sidebar needs no data,
            // so it is already the real one (counts appear when the data arrives); the manager page holds its place.
            <div className={sideNav ? SIDEBAR_GRID : PAGE_GRID}>
              {sideNav ? <Side snap={null} me={me} /> : <SectionNavPlaceholder chips={!noChips} />}
              {/* At least a screen tall, so the footer isn't on screen while loading and then pushed away. */}
              <div className="min-h-[calc(100vh-var(--header-h,64px))] min-w-0">{loading ?? <LoadingSkeleton />}</div>
            </div>
          )
        ) : plain ? (
          children
        ) : embed ? (
          // /demo panes are narrow: HR and manager get their sections from the "Sections" drawer.
          sideNav ? (
            <>
              <Side snap={snap} me={me} compact />
              {children}
            </>
          ) : (
            children
          )
        ) : sideNav ? (
          <div className={SIDEBAR_GRID}>
            {/* The AI Control Room is a top-nav item; on phones (no top nav) it's the first link in the drawer. */}
            <Side snap={snap} me={me} />
            <RevealOnScroll selector="main [data-section]" version={pageKey} />
            <div className="min-w-0">{children}</div>
          </div>
        ) : (
          <div className={PAGE_GRID}>
            <SectionNav version={pageKey} noChips={noChips} />
            <RevealOnScroll selector="main [data-section]" version={pageKey} />
            <div className="min-w-0">{children}</div>
          </div>
        )}
      </main>
      <div className="no-print">
        {snap && me && !embed && !plain && <GuidedTour key={pageKey} role={me.role} version={pageKey} />}
        {snap && me && <AssistantButton me={me} />}
        {snap && <QuizHost snap={snap} />}
        <Toasts />
      </div>

      {!embed && (
        <footer className="no-print border-t-2 border-edge bg-surface">
          <div className={`meta mx-auto flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 sm:px-6 ${CONTAINER}`}>
            <span>
              Data:{" "}
              <b className="font-semibold text-fg">
                {snap?.mode === "supabase" ? "Saved in the database" : snap?.mode === "memory" ? "Demo only — resets when the server restarts" : "…"}
              </b>
            </span>
            <span>
              Updates: <b className="font-semibold text-fg">{sync === "realtime" ? "Instant" : sync === "polling" ? "Every 2 seconds" : "connecting…"}</b>
            </span>
            <span>{snap?.auth === "session" ? "Signed in with your work account." : "The person switcher is a demo — no login."} All people are fictional.</span>
            <span>Demo data resets every night (around 3:30 AM IST).</span>
            {me && (
              <button type="button" className="font-semibold text-accent-text underline-offset-2 hover:underline" onClick={restartTour}>
                Take the tour
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
    </MotionRoot>
  );
}

/** A tiny drawing of the core for the nav item (matches the Control Room's core). */
function CoreIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <ellipse cx="8" cy="8" rx="6.25" ry="2.4" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Top-nav "AI Control Room" (HR). One status dot in a fixed slot: teal and pulsing while an agent run is in progress,
 *  red when urgent items wait for a person (the same numbers as the Control Room). The state is in the link's name. */
function AiRoomLink({ snap, me, active }: { snap: Snapshot | null; me: Employee | null; active: boolean }) {
  const room = useMemo(() => (snap && me ? buildControlRoom(snap, me, [], Date.parse(`${snap.today}T12:00:00Z`)) : null), [snap, me]);
  const local = useLocalRunInFlight();
  const running = local || room?.run?.running === true;
  const urgent = room?.waiting.urgent ?? 0;
  const status = [running && "agents running", urgent > 0 && `${urgent} urgent`].filter(Boolean).join(", ");
  return (
    <Link
      href={`${AI_ROOM}${me ? `?as=${me.id}` : ""}`}
      aria-current={active ? "page" : undefined}
      aria-label={status ? `AI Control Room, ${status}` : undefined}
      title={status ? `AI Control Room — ${status}` : undefined}
      className={`${navCls(active)} inline-flex items-center gap-1.5`}
    >
      <CoreIcon />
      AI Control Room
      <span className="relative flex h-2 w-2 shrink-0" aria-hidden data-ai-dot={running ? "running" : urgent ? "urgent" : "none"}>
        {running ? (
          <>
            <span className="live-ping absolute inline-flex h-full w-full rounded-full bg-accent" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
          </>
        ) : urgent > 0 ? (
          <span className="relative inline-flex h-2 w-2 rounded-full border border-edge bg-bad" />
        ) : null}
      </span>
    </Link>
  );
}

/**
 * "View as" person switcher: a button that opens a menu of people (links, grouped by role) growing out of the
 * button. ↑/↓, Home/End move through the people; Esc closes and returns focus to the button. Same width as before.
 */
/** Real login (DEMO_MODE=false): who you are (from the session) and Sign out — no person switcher. */
function SignOut({ me }: { me: Employee }) {
  return (
    <form method="post" action="/auth/signout" className="flex items-center gap-2">
      <span className="chip normal-case tracking-normal bg-raised">{me.name}</span>
      <button type="submit" className="btn btn-sm">
        Sign out
      </button>
    </form>
  );
}

function RoleSwitcher({ me, people }: { me: Employee; people: Employee[] }) {
  const embed = useEmbed();
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const groups: [string, Employee[]][] = [
    ["New joiners", people.filter((p) => p.role === "joiner")],
    ["Hiring managers", people.filter((p) => p.role === "manager")],
    ["Buddies", people.filter((p) => p.role === "buddy")],
    ["HR", people.filter((p) => p.role === "hr")],
  ];
  const links = () => [...(listRef.current?.querySelectorAll<HTMLAnchorElement>("a[data-person]") ?? [])];
  const onKey = (e: React.KeyboardEvent) => {
    const all = links();
    const i = all.indexOf(document.activeElement as HTMLAnchorElement);
    const n = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (n === null || !all.length) return;
    e.preventDefault();
    all[(n + all.length) % all.length].focus();
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className={`select flex max-w-full min-w-0 items-center justify-between gap-1 text-left ${embed ? "w-[8.5rem]" : "w-[10.5rem]"}`} aria-label={`View as ${me.name} — switch person`}>
          <span className="truncate">{me.name}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-fg-2" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="pop-content"
          aria-label="View as"
          style={{ width: "min(250px, calc(100vw - 24px))", padding: 6 }}
          onOpenAutoFocus={(e) => {
            // Focus the current person, not the first link.
            e.preventDefault();
            (links().find((a) => a.getAttribute("aria-current")) ?? links()[0])?.focus();
          }}
        >
          <div ref={listRef} role="navigation" aria-label="View as" onKeyDown={onKey}>
            {groups.map(([label, list]) => (
              <div key={label}>
                <div className="label px-2 pt-2 pb-1">{label}</div>
                <ul>
                  {list.map((p) => {
                    const on = p.id === me.id;
                    return (
                      <li key={p.id}>
                        <Link
                          href={dashboardFor(p) + (embed ? "&embed=1" : "")}
                          data-person
                          aria-current={on ? "true" : undefined}
                          onClick={() => setOpen(false)}
                          className={`flex min-h-9 items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 text-[15px] outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-edge ${on ? "font-bold" : "font-medium"}`}
                        >
                          {p.name}
                          {on && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Fixed-width "Live" chip: it only pulses. Event text goes to the floating toasts, so the header never changes width. */
function LivePulse() {
  const { toasts, sync } = useData();
  const active = toasts.some((t) => t.live);
  return (
    <span className={`chip normal-case tracking-normal transition-colors ${active ? "bg-accent-soft" : "bg-raised"}`} title={sync === "realtime" ? "Connected to Supabase Realtime" : sync === "polling" ? "Polling for changes every 2 s" : "Connecting…"}>
      <span className="relative flex h-2 w-2">
        {active && <span className="live-ping absolute inline-flex h-full w-full rounded-full bg-accent" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${active ? "bg-accent" : sync === "connecting" ? "bg-neutral" : "bg-ok"}`} />
      </span>
      <Radio className="hidden h-3 w-3 sm:block" aria-hidden />
      Live
    </span>
  );
}

/** Live updates and own-action confirmations: top-right just under the header, above modals and the
 *  assistant button, at most 3 stacked, 6 s each (paused while hovered). Inside /demo panes each iframe
 *  is its own viewport, so they sit under that pane's header. */
function Toasts() {
  const { toasts, dismiss } = useData();
  return (
    <div
      className="pointer-events-none fixed right-3 z-[60] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2 sm:right-4"
      style={{ top: "calc(var(--header-h, 64px) + 0.75rem)" }}
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDone={dismiss} />
      ))}
    </div>
  );
}

const TOAST_ICON = {
  verified: { Icon: BadgeCheck, cls: "bg-accent-soft text-accent-text" },
  approval: { Icon: BellRing, cls: "bg-warn-soft text-warn" },
  plan: { Icon: ArrowRight, cls: "bg-accent-soft text-accent-text" },
  info: { Icon: Radio, cls: "bg-accent-soft text-accent-text" },
} as const;

function ToastItem({ toast, onDone }: { toast: Toast; onDone: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const left = useRef(TOAST_MS);
  useEffect(() => {
    if (paused || toast.sticky) return;
    const started = Date.now();
    const id = setTimeout(() => onDone(toast.id), left.current);
    return () => {
      clearTimeout(id);
      left.current = Math.max(0, left.current - (Date.now() - started));
    };
  }, [paused, toast.id, toast.sticky, onDone]);
  const { Icon, cls } = TOAST_ICON[toast.kind];
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!toast.until) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [toast.until]);
  return (
    <div
      className="toast pointer-events-auto flex items-start gap-3 rounded-[10px] border-2 border-edge bg-raised px-3 py-2.5 text-[15px] leading-[21px]"
      style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-edge ${cls}`} aria-hidden>
        <Icon className="h-4 w-4" strokeWidth={2.5} />
      </span>
      <span className="min-w-0 pt-0.5">
        {toast.live && <b className="font-semibold">Live update · </b>}
        {toast.text}
        {toast.until ? ` — in ${Math.max(0, Math.ceil((toast.until - now) / 1000))} s` : ""}
      </span>
      {toast.action && (
        <button type="button" className="btn btn-sm ml-auto shrink-0 self-center" onClick={toast.action.onClick}>
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

/** While the time slider previews another date (this browser only): say so, write actions are off, one click back. */
function PreviewBanner({ today, clock, me }: { today: string; clock: string; me: Employee }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  return (
    <div className="card mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 bg-warn-soft" role="status">
      <CalendarDays className="h-5 w-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        <b className="font-semibold">Previewing {formatDate(today)}</b> — in this browser only; everyone else sees {formatDate(clock)}. {PREVIEW_NOTE}.
      </p>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await post("/api/clock", { actorId: me.id, today: "reset" });
          } finally {
            setBusy(false);
          }
        }}
      >
        <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? "Going back…" : "Back to today"}
      </button>
    </div>
  );
}

/** The date this browser sees. While the time slider previews another date, says so and offers a one-click reset. */
function DateChip({ today, preview, me }: { today: string; preview: { clock: string } | null; me: Employee | null }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  // A preview (this browser), or — with TIME_SLIDER_MODE=shared — the shared clock moved for everyone.
  const simulated = !!preview || today !== DEMO_TODAY;
  return (
    <span className={`chip normal-case tracking-normal ${simulated ? "bg-warn-soft" : "bg-raised"}`} title={preview ? `Preview in this browser only — everyone else sees ${formatDate(preview.clock)}. Write actions are off.` : simulated ? `The time slider moved the date for everyone. The demo date is ${formatDate(DEMO_TODAY)}.` : "Demo date"}>
      <CalendarDays className="h-4 w-4" aria-hidden />
      <span className="num">{formatDate(today)}</span>
      {simulated && (
        <>
          <span className="font-semibold">· {preview ? "Preview" : "Simulated"}</span>
          {me && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await post("/api/clock", { actorId: me.id, today: "reset" });
                } finally {
                  setBusy(false);
                }
              }}
              className="-my-0.5 ml-0.5 inline-flex items-center gap-0.5 rounded-[6px] border-[1.5px] border-edge bg-raised px-1 py-0.5 font-semibold hover:bg-surface sm:px-1.5"
              aria-label={`Back to today, ${formatDate(preview?.clock ?? DEMO_TODAY)}`}
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              <span className="hidden sm:inline">{busy ? "…" : "Reset"}</span>
            </button>
          )}
        </>
      )}
    </span>
  );
}

/** Placeholder shapes while the first snapshot loads (no layout jump when data arrives). */
function LoadingSkeleton() {
  const block = "skeleton rounded-[14px] border-2 border-line";
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading the latest onboarding data">
      <div className="space-y-2">
        <div className="skeleton h-3 w-40 rounded" />
        <div className="skeleton h-8 w-72 max-w-full rounded" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${block} h-28`} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className={`${block} h-72 lg:col-span-2`} />
        <div className={`${block} h-72`} />
      </div>
      <span className="sr-only">Loading the latest onboarding data…</span>
    </div>
  );
}
