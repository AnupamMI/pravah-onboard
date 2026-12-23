"use client";
// Small presentational building blocks shared by the dashboards.
import { AlertTriangle, CheckCircle2, Circle, CircleDot } from "lucide-react";
import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { isOverdue, daysOverdue } from "@/lib/rules";
import type { Employee, Task, TaskStatus } from "@/lib/types";

export function Ring({ pct, size = 88, stroke = 8, label, sub, tone = "accent" }: { pct: number; size?: number; stroke?: number; label?: string; sub?: string; tone?: "accent" | "ok" | "bad" | "warn" }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = { accent: "var(--accent)", ok: "var(--ok)", bad: "var(--bad)", warn: "var(--warn)" }[tone];
  return (
    <div className="flex flex-col items-center gap-1.5 text-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label ?? "Progress"}: ${pct}%`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--hairline-strong)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.min(100, Math.max(0, pct)) / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dashoffset 600ms ease" }}
        />
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fill="var(--fg)" fontSize={size / 4.4} fontWeight={600}>
          {pct}%
        </text>
      </svg>
      {label && <span className="text-xs font-medium text-fg-2">{label}</span>}
      {sub && <span className="text-[11px] text-fg-3">{sub}</span>}
    </div>
  );
}

export function Bar({ pct, tone = "accent" }: { pct: number; tone?: "accent" | "ok" | "bad" }) {
  const bg = { accent: "bg-accent", ok: "bg-ok", bad: "bg-bad" }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${bg} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Section({ title, hint, action, children, className = "" }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-fg-3">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm text-fg-3">{children}</p>;
}

const STATUS_META: Record<TaskStatus, { label: string; icon: typeof Circle; cls: string }> = {
  not_started: { label: "Not started", icon: Circle, cls: "text-fg-3" },
  in_progress: { label: "In progress", icon: CircleDot, cls: "text-accent-text" },
  completed: { label: "Completed", icon: CheckCircle2, cls: "text-ok" },
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  const m = STATUS_META[status];
  const Icon = m.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${m.cls}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden /> {m.label}
    </span>
  );
}

/** Segmented Not started / In progress / Completed control. Read-only badge when the viewer can't edit. */
export function StatusControl({ task, canEdit, onChange }: { task: Task; canEdit: boolean; onChange: (s: TaskStatus) => Promise<void> }) {
  const [busy, setBusy] = useState<TaskStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!canEdit) return <StatusBadge status={task.status} />;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="inline-flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label={`Status of ${task.title}`}>
        {(Object.keys(STATUS_META) as TaskStatus[]).map((s) => {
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
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${active ? (s === "completed" ? "bg-ok-soft text-ok" : s === "in_progress" ? "bg-accent-soft text-accent-text" : "bg-surface-2 text-fg") : "text-fg-3 hover:text-fg"}`}
            >
              {busy === s ? "…" : STATUS_META[s].label}
            </button>
          );
        })}
      </div>
      {err && <span className="text-[11px] text-bad">{err}</span>}
    </div>
  );
}

export function DueLabel({ task, today }: { task: Task; today: string }) {
  if (task.status === "completed") return <span className="text-xs text-fg-3">Done</span>;
  if (isOverdue(task, today)) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-bad">
        <AlertTriangle className="h-3 w-3" aria-hidden /> {daysOverdue(task, today)}d overdue
      </span>
    );
  }
  return <span className="text-xs text-fg-3">Due {formatDate(task.due_date)}</span>;
}

export function Tag({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "bad" | "accent" | "ok" }) {
  const cls = { default: "border-line text-fg-2", bad: "border-bad/40 bg-bad-soft text-bad", accent: "border-accent/40 bg-accent-soft text-accent-text", ok: "border-ok/40 bg-ok-soft text-ok" }[tone];
  return <span className={`inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-medium uppercase tracking-wide ${cls}`}>{children}</span>;
}

export function Avatar({ person, size = 36 }: { person: Pick<Employee, "name">; size?: number }) {
  const initials = person.name.split(" ").map((p) => p[0]).slice(0, 2).join("");
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent-text" style={{ width: size, height: size, fontSize: size / 2.8 }}>
      {initials}
    </span>
  );
}

export function PersonCard({ person, role }: { person: Employee | null; role: string }) {
  if (!person) return <div className="rounded-xl border border-dashed border-line p-3 text-sm text-fg-3">No {role.toLowerCase()} assigned</div>;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line p-3">
      <Avatar person={person} />
      <div className="min-w-0">
        <div className="label">{role}</div>
        <div className="truncate text-sm font-medium">{person.name}</div>
        <div className="truncate text-xs text-fg-3">{person.designation} · {person.email}</div>
      </div>
    </div>
  );
}
