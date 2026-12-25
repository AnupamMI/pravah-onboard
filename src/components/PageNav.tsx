"use client";
// Page-level helpers for long dashboards: a sticky section menu (left rail on desktop, chips on mobile), a short
// guided tour per role on the first visit, and a "Since your last visit" line. Visit state lives in localStorage
// (wrapped in try/catch — private mode or blocked storage just means no memory, never an error).
import { Compass, X } from "lucide-react";
import { useEffect, useState } from "react";
import { describeEvent } from "@/lib/client/data";
import type { Employee, Role, Snapshot } from "@/lib/types";

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ section menu
type Item = { id: string; title: string };

/** Reads the page's section cards (each has an id + aria-label) and highlights the one in view. */
export function SectionNav({ version }: { version: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    let io: IntersectionObserver | null = null;
    const collect = () => {
      const els = [...document.querySelectorAll<HTMLElement>("main [data-section]")];
      setItems(els.map((e) => ({ id: e.id, title: e.getAttribute("aria-label") ?? e.id })));
      io?.disconnect();
      io = new IntersectionObserver(
        (entries) => {
          const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
          if (top) setActive((top.target as HTMLElement).id);
        },
        { rootMargin: "-20% 0px -65% 0px" },
      );
      els.forEach((e) => io!.observe(e));
    };
    const t = setTimeout(collect, 0);
    return () => {
      clearTimeout(t);
      io?.disconnect();
    };
  }, [version]);

  if (items.length < 4) return null;
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    setActive(id);
    history.replaceState(null, "", `#${id}`);
  };
  return (
    <>
      {/* Desktop: left rail */}
      <nav aria-label="Sections on this page" className="sticky top-[calc(var(--header-h,64px)+24px)] hidden max-h-[calc(100vh-var(--header-h,64px)-48px)] self-start overflow-y-auto pr-1 xl:block">
        <div className="label mb-2 px-2">On this page</div>
        <ul className="space-y-0.5">
          {items.map((i) => (
            <li key={i.id}>
              <a
                href={`#${i.id}`}
                onClick={go(i.id)}
                aria-current={active === i.id ? "location" : undefined}
                className={`block rounded-[8px] border-2 px-2 py-1.5 text-[14px] leading-5 font-semibold transition-colors ${active === i.id ? "border-edge bg-accent-soft text-fg" : "border-transparent text-fg-2 hover:text-fg"}`}
              >
                {i.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {/* Mobile / tablet: chips under the header */}
      <nav aria-label="Sections on this page" className="sticky top-[var(--header-h,64px)] z-20 -mx-4 mb-6 border-b-[1.5px] border-line bg-bg/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 xl:hidden">
        <ul className="flex gap-1.5 overflow-x-auto pb-0.5">
          {items.map((i) => (
            <li key={i.id} className="shrink-0">
              <a href={`#${i.id}`} onClick={go(i.id)} aria-current={active === i.id ? "location" : undefined} className={`chip min-h-9 px-3 normal-case tracking-normal ${active === i.id ? "bg-accent text-accent-fg" : "bg-surface"}`}>
                {i.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

// ------------------------------------------------------------------ guided tour
const TOURS: Record<"joiner" | "manager" | "hr", { target: string; title: string; text: string }[]> = {
  joiner: [
    { target: "this-week", title: "Start here every day", text: "The most urgent things for this week. Open a task to see what proves it's done — some need a short knowledge check." },
    { target: "your-90-day-journey", title: "Your whole 90 days", text: "Every activity from pre-joining to Day 90, by phase. Hover or tap a bar for details." },
    { target: "documents-and-learning", title: "Read before the check", text: "Policies and your learning path. A knowledge check unlocks once you've read its documents to the end — take your time, the check is short." },
    { target: "ask-hr", title: "Ask anything, anonymously", text: "No name is stored. The documents answer first; HR answers the rest publicly for everyone." },
  ],
  manager: [
    { target: "who-needs-attention", title: "Who needs you", text: "Joiners with a warning signal, why, and one or two things to do. Every score shows the signals behind it." },
    { target: "approval-queue", title: "Agents only propose", text: "Reminders, escalations and plan changes wait here. Nothing is sent or changed until you approve." },
    { target: "my-responsibilities", title: "What only you can do", text: "KRAs, buddy calls, shadowing and feedback — plus questions to ask in your next 1:1 after a knowledge check." },
    { target: "waiting-for-your-confirmation", title: "Confirm what happened", text: "When a joiner marks a meeting done, you confirm it so it counts as Verified." },
  ],
  hr: [
    { target: "approval-queue", title: "Decide on proposals", text: "Escalations and plan changes from the agents. Approve, edit or dismiss — messages are SIMULATED." },
    { target: "risks-and-onboarding-health", title: "Who's at risk, and why", text: "Everyone ranked by health, lowest first. Pick a person to see the signals behind the score." },
    { target: "anonymous-questions", title: "Anonymous questions", text: "What the documents couldn't answer. Your reply joins the public FAQ; recurring questions point to document gaps." },
    { target: "time-slider", title: "Move through time", text: "Demo control: change the simulated date and watch every number recompute." },
  ],
};

export function GuidedTour({ role, version }: { role: Role; version: string }) {
  const key = `pravah.tour.${role === "buddy" ? "manager" : role}.v1`;
  const [step, setStep] = useState<number | null>(null);
  const steps = TOURS[role === "buddy" ? "manager" : role].filter((s) => typeof document === "undefined" || document.getElementById(s.target));

  // First visit for this role on this browser: start the tour once the page has rendered.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!store(key)) setStep(0);
    }, 600);
    const restart = () => setStep(0);
    window.addEventListener("pravah:tour", restart);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pravah:tour", restart);
    };
  }, [key]);

  const cur = step !== null ? steps[step] : undefined;
  useEffect(() => {
    if (!cur) return;
    const el = document.getElementById(cur.target);
    if (!el) return;
    el.classList.add("tour-target");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    return () => el.classList.remove("tour-target");
  }, [cur, version]);

  if (step === null || !cur) return null;
  const done = () => {
    store(key, "done");
    setStep(null);
  };
  return (
    <div role="dialog" aria-label={`Tour, step ${step + 1} of ${steps.length}`} className="fixed bottom-24 left-4 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-[14px] border-2 border-edge bg-raised p-4 sm:bottom-6" style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}>
      <div className="flex items-start gap-2">
        <Compass className="mt-0.5 h-5 w-5 shrink-0 text-accent-text" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="label">Tour · {step + 1} of {steps.length}</div>
          <div className="mt-0.5 text-[19px] leading-[26px] font-bold">{cur.title}</div>
        </div>
        <button type="button" className="btn btn-sm min-w-10 px-1.5" onClick={done} aria-label="Skip the tour">
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-2 text-fg-2">{cur.text}</p>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" className="btn btn-sm" onClick={done}>
          Skip
        </button>
        <span className="ml-auto" />
        {step > 0 && (
          <button type="button" className="btn btn-sm" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        <button type="button" className="btn-primary btn-sm" onClick={() => (step + 1 < steps.length ? setStep(step + 1) : done())}>
          {step + 1 < steps.length ? "Next" : "Done"}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ since your last visit
/** "Since your last visit: …" — events newer than this person's last visit on this browser, scoped to their joiners. */
export function SinceLastVisit({ snap, me, joinerIds }: { snap: Snapshot; me: Employee; joinerIds: string[] }) {
  const key = `pravah.lastVisit.${me.id}`;
  const [since, setSince] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSince(store(key) ?? ""), 0);
    // Remember this visit when leaving (or after a minute), so the line keeps describing what's new since LAST time.
    const save = () => store(key, new Date().toISOString());
    const later = setTimeout(save, 60_000);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(t);
      clearTimeout(later);
      window.removeEventListener("pagehide", save);
    };
  }, [key]);
  if (since === null) return null;
  if (!since) return <p className="meta">Welcome — this is your first visit on this browser. The short tour shows you around.</p>;
  const ids = new Set(joinerIds);
  const fresh = snap.events.filter((e) => e.at > since && e.actor !== me.id && e.action !== "seed").filter((e) => {
    const a = (e.after ?? {}) as { employee_id?: string };
    return me.role === "hr" || (a.employee_id ? ids.has(a.employee_id) : ids.has(e.entity_id.split("__")[0]) || e.action.startsWith("anon."));
  });
  const when = timeSince(since);
  if (!fresh.length) return <p className="meta">Since your last visit ({when}): nothing new.</p>;
  return (
    <p className="meta">
      <b className="font-semibold text-fg">Since your last visit ({when}):</b> {fresh.length} update{fresh.length === 1 ? "" : "s"} — {fresh.slice(0, 2).map((e) => describeEvent(e, snap)).join("; ")}
      {fresh.length > 2 ? "; …" : ""}
    </p>
  );
}

function timeSince(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** Restart the tour from anywhere (footer link). */
export function restartTour() {
  window.dispatchEvent(new Event("pravah:tour"));
}
