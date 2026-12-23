"use client";
// Three independent pages (iframes), each with its own Realtime subscription: Joiner | Manager | HR.
// One change in any pane shows up in the other two within ~1 s.
import { PanelRightClose, PanelRightOpen } from "lucide-react";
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

function ToggleIcon({ open }: { open: boolean }) {
  return open ? <PanelRightClose className="h-4 w-4" aria-hidden /> : <PanelRightOpen className="h-4 w-4" aria-hidden />;
}

export default function DemoPage() {
  const [i, setI] = useState(0);
  // HR pane: open by default on large screens, collapsed by default on small ones (pure CSS, no hydration flash).
  const [hrDesktop, setHrDesktop] = useState(true);
  const [hrMobile, setHrMobile] = useState(false);
  const p = PAIRS[i];
  const panes = [
    { key: `j-${p.joiner}`, title: "New Joiner", src: `/joiner?as=${p.joiner}&embed=1`, cls: "flex" },
    { key: `m-${p.manager}`, title: "Hiring Manager", src: `/manager?as=${p.manager}&embed=1`, cls: "flex" },
    { key: "hr", title: "HR", src: "/hr?as=emp_meera&embed=1", cls: `${hrMobile ? "flex" : "hidden"} ${hrDesktop ? "lg:flex" : "lg:hidden"}` },
  ];

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b-2 border-edge bg-surface px-4 py-2.5">
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-[8px] border-2 border-edge bg-accent font-display text-base font-bold text-accent-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>P</span>
          <span className="font-display text-lg font-bold">Live sync demo</span>
        </Link>
        <p className="meta hidden xl:block">Change anything in one pane — the other two update within about a second, no refresh.</p>
        <div className="ml-auto flex items-center gap-2">
          <select className="select" value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Joiner and manager pair">
            {PAIRS.map((x, idx) => (
              <option key={x.label} value={idx}>{x.label}</option>
            ))}
          </select>
          <button type="button" className="btn btn-sm lg:hidden" onClick={() => setHrMobile((o) => !o)} aria-pressed={hrMobile}>
            <ToggleIcon open={hrMobile} /> {hrMobile ? "Hide HR" : "Show HR"}
          </button>
          <button type="button" className="btn btn-sm hidden lg:inline-flex" onClick={() => setHrDesktop((o) => !o)} aria-pressed={hrDesktop}>
            <ToggleIcon open={hrDesktop} /> {hrDesktop ? "Hide HR" : "Show HR"}
          </button>
          <ThemeToggle />
        </div>
      </header>
      <div className={`grid min-h-0 flex-1 gap-3 bg-bg p-3 lg:grid-rows-1 ${hrMobile ? "grid-rows-3" : "grid-rows-2"} ${hrDesktop ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {panes.map((pane) => (
          <div key={pane.key} className={`${pane.cls} min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px] border-2 border-edge bg-bg`} style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}>
            <div className="label border-b-2 border-edge bg-accent-soft px-3 py-1.5 text-fg">{pane.title}</div>
            <iframe src={pane.src} title={pane.title} className="min-h-0 w-full flex-1" />
          </div>
        ))}
      </div>
    </div>
  );
}
