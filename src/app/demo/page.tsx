"use client";
// Three independent pages (iframes), each with its own Realtime subscription: Joiner | Manager | HR.
// One change in any pane shows up in the other two within ~1 s.
// Each pane can be expanded to full width (the others shrink to slim tabs) or collapsed on its own.
// Collapsed panes stay mounted, so their live connection and scroll position survive.
import { Maximize2, Minimize2, PanelLeftClose, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";

const PAIRS = [
  { label: "Sneha ↔ Ananya", joiner: "emp_sneha", manager: "emp_ananya" },
  { label: "Aarav ↔ Rahul", joiner: "emp_aarav", manager: "emp_rahul" },
  { label: "Priya ↔ Neha", joiner: "emp_priya", manager: "emp_neha" },
  { label: "Rohan ↔ Ananya", joiner: "emp_rohan", manager: "emp_ananya" },
  { label: "Kabir ↔ Vikram", joiner: "emp_kabir", manager: "emp_vikram" },
];

type PaneKey = "joiner" | "manager" | "hr";
/** "auto" = default: open, except HR which starts collapsed on small screens (pure CSS, no hydration flash). */
type PaneState = "auto" | "open" | "collapsed";

export default function DemoPage() {
  const [i, setI] = useState(0);
  const [expanded, setExpanded] = useState<PaneKey | null>(null);
  const [state, setState] = useState<Record<PaneKey, PaneState>>({ joiner: "auto", manager: "auto", hr: "auto" });
  const p = PAIRS[i];
  const panes: { key: PaneKey; title: string; src: string }[] = [
    { key: "joiner", title: "New Joiner", src: `/joiner?as=${p.joiner}&embed=1` },
    { key: "manager", title: "Hiring Manager", src: `/manager?as=${p.manager}&embed=1` },
    { key: "hr", title: "HR", src: "/hr?as=emp_meera&embed=1" },
  ];
  const custom = expanded !== null || Object.values(state).some((s) => s !== "auto");

  /** Which of the two renderings (full frame / slim tab) is visible, as classes. */
  const visibility = (key: PaneKey): { frame: string; tab: string } => {
    const mode = expanded ? (expanded === key ? "open" : "collapsed") : state[key];
    if (mode === "open" || (mode === "auto" && key !== "hr")) return { frame: "flex", tab: "hidden" };
    if (mode === "collapsed") return { frame: "hidden", tab: "flex" };
    return { frame: "hidden lg:flex", tab: "flex lg:hidden" }; // HR, auto
  };
  const open = (key: PaneKey) => {
    if (expanded) setExpanded(key);
    else setState((s) => ({ ...s, [key]: "open" }));
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b-2 border-edge bg-surface px-4 py-2.5">
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-[8px] border-2 border-edge bg-accent font-display text-base font-bold text-accent-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>P</span>
          <span className="font-display text-lg font-bold">Live sync demo</span>
        </Link>
        <p className="meta hidden xl:block">Change anything in one pane — the others update within about a second, no refresh. Expand a pane to work in it.</p>
        <div className="ml-auto flex items-center gap-2">
          <select className="select" value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Joiner and manager pair">
            {PAIRS.map((x, idx) => (
              <option key={x.label} value={idx}>{x.label}</option>
            ))}
          </select>
          {custom && (
            <button type="button" className="btn btn-sm" onClick={() => { setExpanded(null); setState({ joiner: "auto", manager: "auto", hr: "auto" }); }}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> <span className="hidden sm:inline">Reset layout</span>
            </button>
          )}
          <ThemeToggle />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 bg-bg p-3 lg:flex-row">
        {panes.map((pane) => {
          const v = visibility(pane.key);
          const isExpanded = expanded === pane.key;
          return (
            <div key={pane.key} className="contents">
              {/* Full pane */}
              <section aria-label={pane.title} className={`${v.frame} min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden rounded-[14px] border-2 border-edge bg-bg`} style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}>
                <div className="flex items-center gap-1 border-b-2 border-edge bg-accent-soft py-1 pr-1 pl-3">
                  <span className="label flex-1 truncate text-fg">{pane.title}</span>
                  <button type="button" className="btn btn-sm px-2 py-0.5" onClick={() => setExpanded(isExpanded ? null : pane.key)} aria-pressed={isExpanded} aria-label={isExpanded ? `Restore ${pane.title} to side-by-side` : `Expand ${pane.title} to full width`}>
                    {isExpanded ? <Minimize2 className="h-3.5 w-3.5" aria-hidden /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden />}
                    <span className="hidden sm:inline">{isExpanded ? "Restore" : "Expand"}</span>
                  </button>
                  {!expanded && (
                    <button type="button" className="btn btn-sm px-2 py-0.5" onClick={() => setState((s) => ({ ...s, [pane.key]: "collapsed" }))} aria-label={`Collapse ${pane.title}`}>
                      <PanelLeftClose className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </div>
                <iframe key={pane.src} src={pane.src} title={pane.title} className="min-h-0 w-full flex-1" />
              </section>

              {/* Slim tab (collapsed) */}
              <button
                type="button"
                onClick={() => open(pane.key)}
                aria-label={`Open ${pane.title}`}
                className={`${v.tab} shrink-0 items-center justify-center gap-2 rounded-[14px] border-2 border-edge bg-accent-soft px-3 py-2 transition-colors hover:bg-raised lg:w-11 lg:flex-col lg:px-0 lg:py-3`}
                style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                <span className="label text-fg lg:[writing-mode:vertical-rl]">{pane.title}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
