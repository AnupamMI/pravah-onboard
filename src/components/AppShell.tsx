"use client";
import { CalendarDays, Radio } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useData } from "@/lib/client/data";
import { dashboardFor, useEmbed } from "@/lib/client/identity";
import { formatDate } from "@/lib/dates";
import type { Employee } from "@/lib/types";
import { AssistantButton } from "./Assistant";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
  { href: "/joiner", label: "New Joiner" },
  { href: "/manager", label: "Manager" },
  { href: "/hr", label: "HR" },
  { href: "/demo", label: "Live demo" },
];

export function AppShell({ me, children }: { me: Employee | null; children: React.ReactNode }) {
  const { snap, error, sync } = useData();
  const embed = useEmbed();
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b-2 border-edge bg-surface">
        <div className={`mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-4 sm:px-6 ${embed ? "py-2" : "py-3"}`}>
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-8 w-8 place-items-center rounded-[8px] border-2 border-edge bg-accent font-display text-base font-bold text-accent-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>P</span>
            <span className={`font-display text-lg font-bold ${embed ? "hidden sm:inline" : ""}`}>Pravah Onboard</span>
          </Link>
          {!embed && (
            <nav className="hidden items-center gap-1 md:flex">
              {NAV.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={pathname === n.href ? "page" : undefined}
                  className={`rounded-[8px] border-2 px-2.5 py-1 text-sm font-semibold transition-colors ${pathname === n.href ? "border-edge bg-accent-soft text-fg" : "border-transparent text-fg-2 hover:text-fg"}`}
                >
                  {n.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-2">
            <LivePulse />
            {snap && (
              <span className="chip bg-raised normal-case tracking-normal" title="Simulated date — HR can move it with the time slider">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden /> <span className="num">{formatDate(snap.today)}</span>
                <span className="sr-only">(simulated date)</span>
              </span>
            )}
            {snap && me && <RoleSwitcher me={me} people={snap.employees} />}
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-8 pb-28 sm:px-6">
        {error && <div className="card mb-6 bg-bad-soft font-medium" role="alert">Couldn&apos;t load data: {error}</div>}
        {!snap ? <p className="meta">Loading the latest onboarding data…</p> : children}
      </main>
      {snap && me && !embed && <AssistantButton me={me} />}

      {!embed && (
        <footer className="border-t-2 border-edge bg-surface">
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
    ["HR", people.filter((p) => p.role === "hr")],
  ];
  return (
    <label className="flex items-center gap-1.5">
      <span className="sr-only">View as</span>
      <select
        className="select max-w-[11rem]"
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

/** Lights up for a few seconds when data changed in another tab or by another person. */
function LivePulse() {
  const { live, sync } = useData();
  const active = !!live;
  return (
    <span
      className={`chip max-w-[16rem] normal-case tracking-normal transition-colors ${active ? "bg-accent-soft" : "bg-raised"}`}
      title={live ? live.text : sync === "realtime" ? "Connected to Supabase Realtime" : "Polling for changes"}
      aria-live="polite"
    >
      <span className="relative flex h-2 w-2">
        {active && <span className="live-ping absolute inline-flex h-full w-full rounded-full bg-accent" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${active ? "bg-accent" : sync === "connecting" ? "bg-neutral" : "bg-ok"}`} />
      </span>
      <Radio className="hidden h-3 w-3 sm:block" aria-hidden />
      <span className="truncate">{live ? live.text : "Live"}</span>
    </span>
  );
}
