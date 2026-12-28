"use client";
import { ArrowRight, BadgeCheck, BellRing, CalendarDays, Radio, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DEMO_TODAY } from "@/data/constants";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { TOAST_MS, useData, type Toast } from "@/lib/client/data";
import { dashboardFor, useEmbed } from "@/lib/client/identity";
import { formatDate } from "@/lib/dates";
import type { Employee } from "@/lib/types";
import { QueueBadge } from "./Agents";
import { AssistantButton } from "./Assistant";
import { ThemeToggle } from "./ThemeToggle";
import { GuidedTour, restartTour, SectionNav, SectionNavPlaceholder } from "./PageNav";
import { RevealOnScroll } from "./Reveal";
import { QuizHost } from "./Verification";

const NAV = [
  { href: "/joiner", label: "New Joiner" },
  { href: "/manager", label: "Manager" },
  { href: "/hr", label: "HR" },
  { href: "/demo", label: "Live demo" },
];

/** plain: no section menu and no tour (single-purpose pages such as the 90-day review pack). */
export function AppShell({ me, children, plain = false, loading }: { me: Employee | null; children: React.ReactNode; plain?: boolean; /** Page-shaped skeleton while the data loads. */ loading?: React.ReactNode }) {
  const { snap, error, sync } = useData();
  const embed = useEmbed();
  const pathname = usePathname();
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
    <div className="flex min-h-screen flex-col">
      <header ref={headerRef} className="no-print sticky top-0 z-30 border-b-2 border-edge bg-surface">
        <div className={`mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 ${embed ? "px-3 py-2" : "px-4 py-3 sm:px-6"}`}>
          {/* In /demo panes the logo and theme toggle live in the demo header (panes follow its theme). */}
          <Link href="/" className={`items-center gap-2 font-semibold tracking-tight ${embed ? "hidden" : "flex"}`}>
            <span className="grid h-8 w-8 place-items-center rounded-[8px] border-2 border-edge bg-accent font-display text-base font-bold text-accent-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>P</span>
            <span className="font-display text-lg font-bold">Pravah Onboard</span>
          </Link>
          {!embed && (
            <nav className="hidden items-center gap-1 md:flex">
              {NAV.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={pathname === n.href || pathname.startsWith(`${n.href}/`) ? "page" : undefined}
                  className={`rounded-[8px] border-2 px-2.5 py-1 text-sm font-semibold transition-colors ${pathname === n.href || pathname.startsWith(`${n.href}/`) ? "border-edge bg-accent-soft text-fg" : "border-transparent text-fg-2 hover:text-fg"}`}
                >
                  {n.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            <LivePulse />
            {snap && me && <QueueBadge snap={snap} me={me} />}
            {snap && <DateChip today={snap.today} me={me} />}
            {snap && me && <RoleSwitcher me={me} people={snap.employees} />}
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
        {!snap ? (
          embed || plain ? (
            (loading ?? <LoadingSkeleton />)
          ) : (
            // Same grid as the loaded page: the "On this page" column + the full-width main column.
            <div className="xl:grid xl:grid-cols-[11.5rem_minmax(0,1fr)] xl:gap-6">
              <SectionNavPlaceholder />
              {/* At least a screen tall, so the footer isn't on screen while loading and then pushed away. */}
              <div className="min-h-[calc(100vh-var(--header-h,64px))] min-w-0">{loading ?? <LoadingSkeleton />}</div>
            </div>
          )
        ) : embed || plain ? (
          children
        ) : (
          <div className="xl:grid xl:grid-cols-[11.5rem_minmax(0,1fr)] xl:gap-6">
            <SectionNav version={pageKey} links={pathname === "/hr" && me?.role === "hr" ? [{ href: `/hr/ai?as=${me.id}`, label: "AI Control Room" }] : []} />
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
          <div className="meta mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 sm:px-6">
            <span>
              Data:{" "}
              <b className="font-semibold text-fg">
                {snap?.mode === "supabase" ? "Supabase Postgres" : snap?.mode === "memory" ? "In-memory store (no Supabase env)" : "…"}
              </b>
            </span>
            <span>
              Sync: <b className="font-semibold text-fg">{sync === "realtime" ? "Realtime" : sync === "polling" ? "Polling every 2 s" : "connecting…"}</b>
            </span>
            <span>Identity switcher is a demo — no login. All people are fictional.</span>
            {me && (
              <button type="button" className="font-semibold text-accent-text underline-offset-2 hover:underline" onClick={restartTour}>
                Take the tour
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

function RoleSwitcher({ me, people }: { me: Employee; people: Employee[] }) {
  const router = useRouter();
  const embed = useEmbed();
  const groups: [string, Employee[]][] = [
    ["New joiners", people.filter((p) => p.role === "joiner")],
    ["Hiring managers", people.filter((p) => p.role === "manager")],
    ["Buddies", people.filter((p) => p.role === "buddy")],
    ["HR", people.filter((p) => p.role === "hr")],
  ];
  return (
    <label className="flex min-w-0 items-center gap-1.5">
      <span className="sr-only">View as</span>
      <select
        className={`select max-w-full min-w-0 ${embed ? "w-[8.5rem]" : "w-[10.5rem]"}`}
        value={me.id}
        onChange={(e) => {
          const next = people.find((p) => p.id === e.target.value);
          if (next) router.push(dashboardFor(next) + (embed ? "&embed=1" : ""));
        }}
      >
        {groups.map(([label, list]) => (
          <optgroup key={label} label={label}>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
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

/** The date everyone sees. When the time slider has moved it, says so and offers a one-click reset. */
function DateChip({ today, me }: { today: string; me: Employee | null }) {
  const { post } = useData();
  const [busy, setBusy] = useState(false);
  const simulated = today !== DEMO_TODAY;
  return (
    <span className={`chip normal-case tracking-normal ${simulated ? "bg-warn-soft" : "bg-raised"}`} title={simulated ? `The time slider moved the date. The demo date is ${formatDate(DEMO_TODAY)}.` : "Demo date"}>
      <CalendarDays className="h-4 w-4" aria-hidden />
      <span className="num">{formatDate(today)}</span>
      {simulated && (
        <>
          <span className="font-semibold">
            · Simulated<span className="hidden sm:inline"> date</span>
          </span>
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
              aria-label={`Reset to the demo date, ${formatDate(DEMO_TODAY)}`}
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
