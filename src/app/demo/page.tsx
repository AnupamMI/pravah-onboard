"use client";
// Split view that proves live sync: two independent pages (iframes), each with its own Realtime subscription.
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";

const PRESETS = [
  { label: "Sneha (joiner) ↔ Ananya (manager)", left: "/joiner?as=emp_sneha", right: "/manager?as=emp_ananya" },
  { label: "Aarav (joiner) ↔ Rahul (manager)", left: "/joiner?as=emp_aarav", right: "/manager?as=emp_rahul" },
  { label: "Priya (joiner) ↔ HR (Meera)", left: "/joiner?as=emp_priya", right: "/hr?as=emp_meera" },
];

export default function DemoPage() {
  const [i, setI] = useState(0);
  const p = PRESETS[i];
  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-sm font-bold text-accent-fg">P</span>
          Live sync demo
        </Link>
        <p className="hidden text-xs text-fg-3 lg:block">Change a task on the left — it appears on the right within ~1 s, no refresh.</p>
        <div className="ml-auto flex items-center gap-2">
          <select className="rounded-lg border border-line-strong bg-surface-2 px-2 py-1.5 text-sm" value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Pair">
            {PRESETS.map((x, idx) => (
              <option key={x.label} value={idx}>
                {x.label}
              </option>
            ))}
          </select>
          <ThemeToggle />
        </div>
      </header>
      <div className="grid flex-1 grid-rows-2 gap-px bg-line lg:grid-cols-2 lg:grid-rows-1">
        <iframe key={p.left} src={`${p.left}&embed=1`} title="Left view" className="h-full w-full bg-bg" />
        <iframe key={p.right} src={`${p.right}&embed=1`} title="Right view" className="h-full w-full bg-bg" />
      </div>
    </div>
  );
}
