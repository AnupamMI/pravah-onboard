"use client";
// Design-system primitives (soft neo-brutalism). Every dashboard is built from these.
import { ChevronDown, HelpCircle, X, type LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ExplainKey } from "@/lib/explain";
import { BAND_LABEL, HEALTH, type Band, type Health } from "@/lib/health";
import { daysOverdue, isOverdue } from "@/lib/rules";
import type { Employee, Task, TaskStatus } from "@/lib/types";
import { GlidePill } from "./Motion";
import { InfoButton, Pop } from "./Tip";

// ------------------------------------------------------------------ status (one visual language everywhere)
export type VisualStatus = TaskStatus | "overdue";
/** Fill colours. Status colours are only ever used for status. In-progress = brand teal ("active"). */
export const STATUS_COLOR: Record<VisualStatus, string> = {
  completed: "var(--ok)",
  in_progress: "var(--accent)",
  awaiting_verification: "var(--warn)",
  overdue: "var(--bad)",
  not_started: "var(--neutral)",
  not_needed: "var(--neutral)",
};
export const STATUS_TINT: Record<VisualStatus, string> = {
  completed: "bg-ok-soft",
  in_progress: "bg-accent-soft",
  awaiting_verification: "bg-warn-soft",
  overdue: "bg-bad-soft",
  not_started: "bg-neutral-soft",
  not_needed: "bg-neutral-soft",
};
export const STATUS_LABEL: Record<VisualStatus, string> = { completed: "Completed", in_progress: "In progress", awaiting_verification: "Awaiting verification", overdue: "Overdue", not_started: "Not started", not_needed: "Not needed" };

export function visualStatus(t: Task, today: string): VisualStatus {
  if (t.status === "completed") return "completed";
  if (isOverdue(t, today)) return "overdue";
  return t.status;
}

/** The ONE status chip per row. Overdue wins over in-progress / not-started. */
export function StatusChip({ task, today }: { task: Task; today: string }) {
  const v = visualStatus(task, today);
  return (
    <span className={`chip ${STATUS_TINT[v]}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[v] }} aria-hidden />
      {v === "overdue" ? `${daysOverdue(task, today)}d late` : v === "awaiting_verification" ? "To verify" : STATUS_LABEL[v]}
    </span>
  );
}

export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-fg-2">
      {items.map(([label, color]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] border border-edge" style={{ background: color }} aria-hidden /> {label}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ layout
/** "Risks & onboarding health" → "risks-and-onboarding-health": section ids for the section menu and the tour. */
export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Section card: teal-tint icon tab + title (24/30) + one-line subtitle + optional ⓘ. */
export function Section({
  title,
  subtitle,
  icon: Icon,
  info,
  action,
  children,
  className = "",
  id,
  count,
  titleExtra,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  info?: ExplainKey;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
  /** Optional count shown next to this section in the "On this page" menu. */
  count?: number;
  /** A small control right after the title (e.g. a "?" that reopens a guide). */
  titleExtra?: React.ReactNode;
}) {
  return (
    <section className={`card ${className}`} id={id ?? slug(title)} aria-label={title} data-section data-count={count && count > 0 ? count : undefined}>
      <header className="mb-5 flex flex-wrap items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
          <Icon className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-[min(100%_-_3.25rem,15rem)] flex-1">
          <div className="flex items-center gap-1">
            <h2 tabIndex={-1} className="text-[22px] leading-[28px] font-bold outline-none sm:text-[26px] sm:leading-[32px] focus-visible:outline-2 focus-visible:outline-accent">{title}</h2>
            {info && <InfoButton k={info} />}
            {titleExtra}
          </div>
          <p className="meta mt-0.5">{subtitle}</p>
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  );
}

/** Page title: display face, 40px on dashboards. `highlight` puts the highlighter block behind one key phrase in the title. */
export function PageHeader({ eyebrow, title, subtitle, highlight }: { eyebrow: string; title: string; subtitle: string; highlight?: string }) {
  const i = highlight ? title.indexOf(highlight) : -1;
  return (
    <header>
      <p className="label">{eyebrow}</p>
      <h1 className="mt-1 text-[32px] leading-[38px] sm:text-[40px] sm:leading-[46px]">
        {i < 0 ? title : (<>{title.slice(0, i)}<span className="hl">{highlight}</span>{title.slice(i + highlight!.length)}</>)}
      </h1>
      <p className="meta mt-2 text-[16px] leading-[1.55]">{subtitle}</p>
    </header>
  );
}

/** One metric in the strip: label, big mono number with unit, sub line, ⓘ. */
export function Metric({ label, value, unit, sub, info, tone }: { label: string; value: string | number; unit?: string; sub?: string; info?: ExplainKey; tone?: "bad" | "ok" }) {
  return (
    <div className="card flex flex-col gap-1 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-1">
        <span className="label">{label}</span>
        {info && <InfoButton k={info} />}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className={`num text-[32px] leading-none sm:text-[40px] ${tone === "bad" ? "text-bad" : ""}`}>{value}</span>
        {unit && <span className="text-sm font-medium text-fg-2">{unit}</span>}
      </div>
      {sub && <span className="meta">{sub}</span>}
    </div>
  );
}

export function MetricStrip({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">{children}</div>;
}

/** An empty state: one short friendly line, then (optionally) the next thing to do. */
export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border-2 border-dashed border-line px-4 py-6 text-center">
      <div className="font-semibold">{title}</div>
      {children && <p className="meta mt-1">{children}</p>}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

/** Loading placeholder rows (a soft pulse; static with reduced motion). */
export function Skeleton({ rows = 3, className = "h-14" }: { rows?: number; className?: string }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`skeleton rounded-[10px] ${className}`} />
      ))}
    </div>
  );
}

/** Loading placeholder in the final layout: section cards with a title line and rows (never an empty box). */
export function SectionsSkeleton({ label, sections = 2, rows = 4, className = "" }: { label: string; sections?: number; rows?: number; className?: string }) {
  return (
    <div className={`space-y-8 ${className}`} aria-busy="true" aria-label={label}>
      {Array.from({ length: sections }, (_, i) => (
        <div key={i} className="card">
          <div className="mb-1 flex items-center gap-3">
            <div className="skeleton h-9 w-9 rounded-[10px]" />
            <div className="skeleton h-6 w-56 max-w-[60%] rounded-[8px]" />
          </div>
          <div className="skeleton mb-5 h-4 w-80 max-w-[80%] rounded-[6px]" />
          <div className="space-y-2">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="skeleton h-14 rounded-[10px]" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Bar({ pct, color = "var(--accent)", label, height = 10 }: { pct: number; color?: string; label?: string; height?: number }) {
  return (
    <div className="w-full overflow-hidden rounded-full border-[1.5px] border-edge bg-surface-2" style={{ height }} role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full transition-[width] duration-500" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function Tag({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "bad" | "accent" | "ok" | "warn" }) {
  const cls = { default: "bg-neutral-soft", bad: "bg-bad-soft", accent: "bg-accent-soft", ok: "bg-ok-soft", warn: "bg-warn-soft" }[tone];
  return <span className={`chip ${cls}`}>{children}</span>;
}

export function Avatar({ person, size = 36 }: { person: Pick<Employee, "name">; size?: number }) {
  const initials = person.name.split(" ").map((p) => p[0]).slice(0, 2).join("");
  return (
    <span className="grid shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft font-display font-bold text-accent-text" style={{ width: size, height: size, fontSize: size / 2.7 }} aria-hidden>
      {initials}
    </span>
  );
}

export function PersonRow({ person, role }: { person: Employee | null; role: string }) {
  if (!person) return <div className="meta py-3">No {role.toLowerCase()} assigned yet.</div>;
  return (
    <div className="flex items-center gap-3 py-3">
      <Avatar person={person} size={40} />
      <div className="min-w-0">
        <div className="label">{role}</div>
        <div className="truncate font-semibold">{person.name}</div>
        <div className="meta truncate">{person.designation}</div>
      </div>
    </div>
  );
}

/** Animated open/close region (180ms ease-out; instant with prefers-reduced-motion). */
export function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    // Children stay mounted so closing animates too; `inert` keeps hidden content out of tab order.
    <div className="expand" data-open={open} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return <ChevronDown className={`h-4 w-4 shrink-0 text-fg-2 transition-transform duration-200 ease-out ${open ? "rotate-180" : ""}`} aria-hidden />;
}

/** "Show all (n)" for lists that collapse to their top items. */
export function ShowAll({ total, shown, open, onToggle }: { total: number; shown: number; open: boolean; onToggle: () => void }) {
  if (total <= shown) return null;
  return (
    <button type="button" className="btn btn-sm mt-3" onClick={onToggle} aria-expanded={open}>
      {open ? "Show fewer" : `Show all (${total})`}
    </button>
  );
}

// ------------------------------------------------------------------ status control
export function StatusControl({ task, onChange, options = ["not_started", "in_progress", "completed"] }: { task: Task; onChange: (s: TaskStatus) => Promise<void>; options?: TaskStatus[] }) {
  const [busy, setBusy] = useState<TaskStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Status of ${task.title}`}>
        {options.map((s) => {
          const active = task.status === s;
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={busy !== null}
              onClick={async () => {
                if (active) return;
                setBusy(s);
                setErr(null);
                try {
                  await onChange(s);
                } catch (e) {
                  setErr((e as Error).message);
                } finally {
                  setBusy(null);
                }
              }}
              className={`min-h-10 rounded-[8px] border-2 border-edge px-3 py-1.5 text-[14px] font-semibold transition-colors ${active ? "bg-accent text-accent-fg" : "bg-raised text-fg hover:bg-surface-2"}`}
            >
              {busy === s ? "Saving…" : STATUS_LABEL[s]}
            </button>
          );
        })}
      </div>
      {err && <span className="text-[14px] font-medium text-bad" role="alert">{err}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ health
export const BAND_COLOR: Record<Band, string> = { on_track: "var(--ok)", watch: "var(--warn)", needs_support: "var(--bad)" };
export const BAND_TINT: Record<Band, string> = { on_track: "bg-ok-soft", watch: "bg-warn-soft", needs_support: "bg-bad-soft" };
export const HEALTH_DISCLAIMER = "Early-warning indicator, not a performance judgement.";

export function BandChip({ band }: { band: Band }) {
  return (
    <span className={`chip ${BAND_TINT[band]}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_COLOR[band] }} aria-hidden />
      {BAND_LABEL[band]}
    </span>
  );
}

/** The signals that lower the score, biggest first (the score floor is not a signal; see floorNote). */
export function scoreSignals(health: Health) {
  return health.signals.filter((s) => s.key !== "floor").sort((a, b) => a.points - b.points);
}
/** The main reason in one line, e.g. "Mandatory / compliance overdue — 6 tasks, worst: Business Orientation (30d late)". */
export function mainReason(health: Health): string | null {
  const top = scoreSignals(health)[0];
  return top ? `${top.label} — ${top.detail}` : null;
}
/** Footnote when the floor applies: "Signals add up to 94; scores never go below 20, so the score shows 20." */
export function floorNote(health: Health): string | null {
  if (!health.signals.some((s) => s.key === "floor")) return null;
  const lost = scoreSignals(health).reduce((t, s) => t - s.points, 0);
  return `Signals add up to ${lost}; scores never go below ${HEALTH.FLOOR}, so the score shows ${health.score}.`;
}

/**
 * Signal breakdown as a mini bar list: each bar's length = points lost.
 * `limit` shows only the biggest signals (with `onSeeAll`, or an inline "Show all" toggle); `columns` = two columns from 1280px.
 */
export function WhyList({ health, limit, onSeeAll, columns = false, header = true, disclaimer = true }: { health: Health; limit?: number; onSeeAll?: () => void; columns?: boolean; header?: boolean; disclaimer?: boolean }) {
  const all = scoreSignals(health);
  const [expanded, setExpanded] = useState(false);
  const shown = limit && !expanded ? all.slice(0, limit) : all;
  const hiddenCount = all.length - shown.length;
  const max = Math.max(10, ...all.map((s) => Math.abs(s.points)));
  const floor = floorNote(health);
  return (
    <div className="space-y-3">
      {header && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-display text-base font-bold">
            Health <span className="num">{health.score}</span>
            <span className="text-fg-3">/100</span>
          </span>
          <BandChip band={health.band} />
        </div>
      )}
      {all.length === 0 ? (
        <p className="text-fg-2">No warning signals — every check passes.</p>
      ) : (
        <ul className={columns ? "grid grid-cols-1 gap-x-8 gap-y-3 xl:grid-cols-2" : "space-y-2.5"}>
          {shown.map((s) => (
            <li key={s.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold">{s.label}</span>
                <span className="num text-bad">{s.points}</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-bad" style={{ width: `${(Math.abs(s.points) / max) * 100}%` }} />
              </div>
              <div className="meta mt-0.5">{s.detail}</div>
            </li>
          ))}
        </ul>
      )}
      {hiddenCount > 0 && (
        <button type="button" className="btn btn-sm" onClick={() => (onSeeAll ? onSeeAll() : setExpanded(true))}>
          See all signals ({all.length})
        </button>
      )}
      {(!limit || expanded) && health.flags.length > 0 && (
        <ul className="space-y-1.5 border-t border-line pt-2">
          {health.flags.map((f) => (
            <li key={f.key} className="flex gap-2">
              <span className="chip shrink-0 bg-warn-soft">Flag</span>
              <span>
                <span className="font-semibold">{f.label}</span>
                <span className="meta block">{f.detail} · a flag to look at, not points</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="meta border-t border-line pt-2">
        {floor ?? "100 − signals = score."}
        {disclaimer && ` ${HEALTH_DISCLAIMER}`}
      </p>
    </div>
  );
}

/** Score dot + number, and a "Why?" popover with the breakdown. */
export function HealthBadge({ health, name }: { health: Health; name: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`chip ${BAND_TINT[health.band]}`} aria-label={`${name}'s health ${health.score}, ${BAND_LABEL[health.band]}`}>
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_COLOR[health.band] }} aria-hidden />
        <span className="num normal-case tracking-normal">{health.score}</span>
      </span>
      <Pop
        label={`Why is ${name}'s health ${health.score}?`}
        align="end"
        trigger={
          <button type="button" className="inline-flex items-center gap-0.5 rounded text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline">
            <HelpCircle className="h-4 w-4" aria-hidden /> Why?
          </button>
        }
      >
        <WhyList health={health} limit={3} />
      </Pop>
    </span>
  );
}

/** Open modals, oldest first: Esc goes to the last one. */
const MODAL_STACK: symbol[] = [];

export function Modal({ title, onClose, children, layer = "z-50" }: { title: string; onClose: () => void; children: React.ReactNode; /** Stacking class (the journey map opens its task above itself). */ layer?: string }) {
  // Origin-aware: the panel grows out of the button that opened it (the focused element at mount).
  const panel = useRef<HTMLDivElement>(null);
  const [origin] = useState(() => {
    if (typeof document === "undefined") return null;
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return null;
    const r = a.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  useLayoutEffect(() => {
    const el = panel.current;
    // offsetLeft/Top: the panel's untransformed spot inside the fixed overlay (= the viewport).
    if (el && origin) el.style.transformOrigin = `${origin.x - el.offsetLeft}px ${origin.y - el.offsetTop}px`;
  }, [origin]);
  // Esc closes only the topmost window (a task opened from the journey map over "First 90 days" closes alone).
  const id = useRef(Symbol("modal"));
  useEffect(() => {
    const me = id.current;
    MODAL_STACK.push(me);
    return () => {
      const i = MODAL_STACK.lastIndexOf(me);
      if (i >= 0) MODAL_STACK.splice(i, 1);
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && MODAL_STACK[MODAL_STACK.length - 1] === id.current && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className={`fixed inset-0 ${layer} flex items-end justify-center bg-ink/40 sm:items-center sm:p-4`} onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <m.div
        ref={panel}
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.18, ease: [0.2, 0.9, 0.3, 1] }}
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-[14px] border-2 border-edge bg-raised p-6 sm:rounded-[14px]"
        style={{ boxShadow: "6px 6px 0 var(--shadow-ink)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-[19px] leading-[26px] font-bold">{title}</h3>
          <button type="button" className="btn btn-sm min-w-10 px-1.5" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </m.div>
    </div>,
    document.body,
  );
}

/** Remembered tab (localStorage, per key); falls back to the first tab. */
export function useRememberedTab<T extends string>(key: string, ids: readonly T[]): [T, (t: T) => void] {
  const [tab, setTab] = useState<T>(ids[0]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key) as T | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (saved && ids.includes(saved)) setTab(saved);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = (t: T) => {
    setTab(t);
    try {
      localStorage.setItem(key, t);
    } catch {}
  };
  return [tab, set];
}

/**
 * Tabs as a segmented control (WAI-ARIA tabs pattern): ←/→, Home/End move between tabs, Tab moves into the panel.
 * Controlled, so other buttons (e.g. "See all signals") can switch the tab.
 */
export function SegmentedTabs<T extends string>({ id, label, tabs, value, onChange }: { id: string; label: string; tabs: { id: T; label: string; content: React.ReactNode }[]; value: T; onChange: (t: T) => void }) {
  const i = Math.max(0, tabs.findIndex((t) => t.id === value));
  const move = (e: React.KeyboardEvent) => {
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const t = tabs[(n + tabs.length) % tabs.length];
    onChange(t.id);
    document.getElementById(`${id}-tab-${t.id}`)?.focus();
  };
  return (
    <div>
      <div role="tablist" aria-label={label} className="relative flex rounded-[12px] border-2 border-edge bg-surface-2 p-1" onKeyDown={move}>
        <GlidePill active={tabs[i].id} className="rounded-[8px] border-2 border-edge bg-raised shadow-[2px_2px_0_var(--shadow-ink)]" />
        {tabs.map((t) => {
          const on = t.id === tabs[i].id;
          return (
            <button
              key={t.id}
              id={`${id}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`${id}-panel`}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(t.id)}
              data-glide-key={t.id}
              // Until the gliding pill has measured (data-glide="ready"), the selected tab draws its own highlight.
              className={`relative z-[1] min-h-10 flex-1 rounded-[8px] border-2 px-2 text-[14px] font-semibold whitespace-nowrap transition-colors sm:px-4 sm:text-[15px] ${on ? "border-edge bg-raised text-fg shadow-[2px_2px_0_var(--shadow-ink)] [[data-glide=ready]_&]:border-transparent [[data-glide=ready]_&]:bg-transparent [[data-glide=ready]_&]:shadow-none" : "border-transparent text-fg-2 hover:text-fg"}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tabs[i].id}`} tabIndex={0} className="mt-5 rounded-[8px]">
        {tabs[i].content}
      </div>
    </div>
  );
}
