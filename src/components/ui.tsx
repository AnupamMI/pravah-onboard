"use client";
// Small presentational building blocks shared by the dashboards.
import { ChevronDown, HelpCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BAND_LABEL, type Band, type Health } from "@/lib/health";
import { daysOverdue, isOverdue } from "@/lib/rules";
import type { Employee, Task, TaskStatus } from "@/lib/types";
import { Hover, HoverBody } from "./Hover";

// ------------------------------------------------------------------ status (one visual language everywhere)
export type VisualStatus = TaskStatus | "overdue";
export const STATUS_COLOR: Record<VisualStatus, string> = {
  completed: "var(--ok)",
  in_progress: "var(--accent)",
  overdue: "var(--bad)",
  not_started: "var(--neutral)",
};
export const STATUS_LABEL: Record<VisualStatus, string> = { completed: "Completed", in_progress: "In progress", overdue: "Overdue", not_started: "Not started" };

export function visualStatus(t: Task, today: string): VisualStatus {
  if (t.status === "completed") return "completed";
  if (isOverdue(t, today)) return "overdue";
  return t.status;
}

/** The ONE status chip per row. Overdue wins over in-progress / not-started. */
export function StatusChip({ task, today }: { task: Task; today: string }) {
  const v = visualStatus(task, today);
  const cls = {
    completed: "bg-ok-soft text-ok",
    in_progress: "bg-accent-soft text-accent-text",
    overdue: "bg-bad-soft text-bad",
    not_started: "bg-surface-2 text-fg-3",
  }[v];
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {v === "overdue" ? `${daysOverdue(task, today)}d overdue` : STATUS_LABEL[v]}
    </span>
  );
}

export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-fg-3">
      {items.map(([label, color]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: color }} /> {label}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ layout
export function Section({ title, hint, action, children, className = "", id }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${className}`} id={id} aria-label={title}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-fg-3">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-surface-2 px-3 py-4 text-center text-sm text-fg-3">{children}</p>;
}

export function Bar({ pct, color = "var(--accent)", label }: { pct: number; color?: string; label?: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function Tag({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "bad" | "accent" | "ok" }) {
  const cls = { default: "bg-surface-2 text-fg-2", bad: "bg-bad-soft text-bad", accent: "bg-accent-soft text-accent-text", ok: "bg-ok-soft text-ok" }[tone];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${cls}`}>{children}</span>;
}

export function Avatar({ person, size = 36 }: { person: Pick<Employee, "name">; size?: number }) {
  const initials = person.name.split(" ").map((p) => p[0]).slice(0, 2).join("");
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent-text" style={{ width: size, height: size, fontSize: size / 2.8 }} aria-hidden>
      {initials}
    </span>
  );
}

export function PersonRow({ person, role }: { person: Employee | null; role: string }) {
  if (!person) return <div className="py-2 text-sm text-fg-3">No {role.toLowerCase()} assigned</div>;
  return (
    <div className="flex items-center gap-3 py-2">
      <Avatar person={person} />
      <div className="min-w-0">
        <div className="text-[11px] text-fg-3">{role}</div>
        <div className="truncate text-sm font-medium">{person.name}</div>
        <div className="truncate text-xs text-fg-3">{person.designation}</div>
      </div>
    </div>
  );
}

/** Click-to-expand container used instead of long lists. */
export function Expandable({ summary, children, defaultOpen = false }: { summary: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl transition-colors hover:bg-surface-2/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-2 py-2 text-left">
        <div className="min-w-0 flex-1">{summary}</div>
        <ChevronDown className={`h-4 w-4 shrink-0 text-fg-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && <div className="px-2 pb-3">{children}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ status control
export function StatusControl({ task, onChange }: { task: Task; onChange: (s: TaskStatus) => Promise<void> }) {
  const [busy, setBusy] = useState<TaskStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <div className="inline-flex w-fit rounded-lg bg-surface-2 p-0.5" role="radiogroup" aria-label={`Status of ${task.title}`}>
        {(["not_started", "in_progress", "completed"] as TaskStatus[]).map((s) => {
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
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${active ? "bg-surface text-fg shadow-sm" : "text-fg-3 hover:text-fg"}`}
            >
              {busy === s ? "Saving…" : STATUS_LABEL[s]}
            </button>
          );
        })}
      </div>
      {err && <span className="text-[11px] text-bad">{err}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ health
export const BAND_COLOR: Record<Band, string> = { on_track: "var(--ok)", watch: "var(--warn)", needs_support: "var(--bad)" };
export const BAND_SOFT: Record<Band, string> = { on_track: "bg-ok-soft text-ok", watch: "bg-warn-soft text-warn", needs_support: "bg-bad-soft text-bad" };

export function BandChip({ band }: { band: Band }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${BAND_SOFT[band]}`}>{BAND_LABEL[band]}</span>;
}

export const HEALTH_DISCLAIMER = "Early-warning indicator, not a performance judgement.";

export function WhyList({ health }: { health: Health }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-semibold text-fg">Health {health.score}/100</span>
        <BandChip band={health.band} />
      </div>
      {health.signals.length === 0 ? (
        <p className="text-fg-2">No warning signals — every check passes.</p>
      ) : (
        <ul className="space-y-1.5">
          <li className="flex justify-between text-fg-3"><span>Start</span><span>100</span></li>
          {health.signals.map((s) => (
            <li key={s.key} className="flex justify-between gap-3">
              <span>
                <span className="font-medium text-fg">{s.label}</span>
                <span className="block text-fg-3">{s.detail}</span>
              </span>
              <span className="shrink-0 font-semibold text-bad">{s.points}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line pt-2 text-[11px] text-fg-3">{HEALTH_DISCLAIMER} Rules in src/lib/health.ts.</p>
    </div>
  );
}

/** Score + band, hover for a preview, "Why?" for the full breakdown. */
export function HealthBadge({ health, name }: { health: Health; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-1.5">
      <Hover content={<WhyList health={health} />} width={300}>
        <span className="inline-flex items-center gap-1.5 rounded-full py-0.5 text-sm font-semibold" style={{ color: BAND_COLOR[health.band] }}>
          <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[health.band] }} aria-hidden />
          {health.score}
        </span>
      </Hover>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent-text hover:underline">
        <HelpCircle className="h-3 w-3" aria-hidden /> Why?
      </button>
      {open && (
        <Modal title={`Why is ${name.split(" ")[0]}'s health ${health.score}?`} onClose={() => setOpen(false)}>
          <WhyList health={health} />
        </Modal>
      )}
    </span>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface p-5 text-sm shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold">{title}</h3>
          <button type="button" className="rounded-lg p-1 text-fg-3 hover:bg-surface-2 hover:text-fg" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export { HoverBody };
