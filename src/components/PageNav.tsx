"use client";
// Page-level helpers for long dashboards: a sticky section menu (left rail on desktop, chips on mobile), a short
// guided tour per role on the first visit, and a "Since your last visit" line. Visit state lives in localStorage
// (wrapped in try/catch — private mode or blocked storage just means no memory, never an error).
import { ArrowUpRight, Compass, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { hrTabQuery, type HrTab, type HrTabId } from "@/lib/hrTabs";
import { pickActive, readingLine, scrollProgress, shortLabel } from "@/lib/scrollspy";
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
type Item = { id: string; title: string; label: string; count: number | null; tab?: HrTabId };

/** Runs fn once the element is in the page (a tab's sections load a moment after the tab switches); gives up after 6 s. */
function whenPresent(id: string, fn: () => void) {
  const start = Date.now();
  const tick = () => {
    if (document.getElementById(id)) fn();
    else if (Date.now() - start < 6000) setTimeout(tick, 60);
  };
  tick();
}

const USER_SCROLL = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const headerH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 64;

/**
 * "On this page": reads the page's section cards (id + aria-label + optional data-count).
 * Desktop (≥1280px): sticky left rail with a sliding pill and a reading-progress line.
 * Below 1280px: a sticky, horizontally scrolling chip row (hides on scroll down on phones).
 * Scroll-spy: the section in the reading zone near the top (`pickActive`), recomputed on IntersectionObserver
 * changes and scroll. Click → smooth scroll (scroll-margin-top clears the header), focus moves to the
 * section heading, the hash is pushed without a jump, back / forward scroll to the section.
 */
/** links: other pages, shown as the first chips on phones only (wider screens have them in the top nav).
 *  tabs: a tabbed page (HR: Overview, People, Feedback, AI, Tools — marked by [data-hr-tabs] on the page). The rail
 *  lists every tab's sections under the tab's name; a click on a section in another tab switches the tab, then
 *  scrolls. The chip row (below 1280px) shows the open tab's sections only — the page's own tab row is right there. */
/** noChips: a page known to have no section chips (the demo-scale view) — no chip row is reserved before the scan. */
export function SectionNav({ version, links = [], tabs, noChips = false }: { version: string; links?: { href: string; label: string }[]; tabs?: HrTab[]; noChips?: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [openTab, setOpenTab] = useState<HrTabId | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [hidden, setHidden] = useState(false);
  const lock = useRef<string | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLUListElement>(null);
  const chipNavRef = useRef<HTMLElement>(null);
  const [railPill, setRailPill] = useState<{ y: number; h: number } | null>(null);
  const [rowPill, setRowPill] = useState<{ x: number; w: number; y: number; h: number } | null>(null);
  const [fade, setFade] = useState("");
  const rowTouch = useRef(0); // last time the person touched the chip row (don't auto-scroll it under their finger)
  const press = useRef<{ x: number; y: number } | null>(null);

  // Collect sections (again when the page or its sections change).
  useEffect(() => {
    let sig = "";
    const collect = () => {
      const els = [...document.querySelectorAll<HTMLElement>("main [data-section]")];
      const fromDom: Item[] = els.map((e) => {
        const title = e.getAttribute("aria-label") ?? e.id;
        const c = e.getAttribute("data-count");
        return { id: e.id, title, label: shortLabel(title), count: c ? Number(c) : null };
      });
      const tabbed = tabs ? (document.querySelector<HTMLElement>("main [data-hr-tabs]")?.dataset.hrTabs as HrTabId | undefined) : undefined;
      let next = fromDom;
      if (tabs && tabbed) {
        // Every tab's sections, in tab order; counts come from the sections that are on the page now.
        const dom = new Map(fromDom.map((i) => [i.id, i]));
        const listed = new Set(tabs.flatMap((t) => t.sections.map((x) => x.id)));
        next = tabs.flatMap((t) => [
          ...t.sections.map((x) => ({ id: x.id, title: x.title, label: shortLabel(x.title), count: dom.get(x.id)?.count ?? null, tab: t.id })),
          // A section on the page that the tab list doesn't know yet: shown under the open tab, never dropped.
          ...(t.id === tabbed ? fromDom.filter((i) => !listed.has(i.id)).map((i) => ({ ...i, tab: t.id })) : []),
        ]);
      }
      const n = JSON.stringify([tabbed, next]);
      if (n !== sig) {
        sig = n;
        setItems(next);
        setOpenTab(tabbed ?? null);
      }
    };
    const t = setTimeout(collect, 0);
    let deb: ReturnType<typeof setTimeout> | undefined;
    const main = document.querySelector("main");
    const mo = new MutationObserver(() => {
      clearTimeout(deb);
      deb = setTimeout(collect, 250);
    });
    if (main) mo.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-count", "data-hr-tabs"] });
    return () => {
      clearTimeout(t);
      clearTimeout(deb);
      mo.disconnect();
    };
  }, [version, tabs]);

  // Scroll-spy + progress + hide-on-scroll-down (phones only).
  useEffect(() => {
    if (!items.length) return;
    let frame = 0;
    let lastY = window.scrollY;
    const phone = window.matchMedia("(max-width: 767px)");
    const compute = () => {
      frame = 0;
      // The chosen section left the page (another tab, or Back): stop holding it as active.
      if (lock.current && !document.getElementById(lock.current)) lock.current = null;
      const vh = window.innerHeight;
      const y = window.scrollY;
      const sh = document.documentElement.scrollHeight;
      setProgress(scrollProgress(y, sh, vh));
      const chipH = chipNavRef.current && chipNavRef.current.offsetParent ? chipNavRef.current.offsetHeight : 0;
      const line = readingLine(headerH() + chipH, vh);
      const rects = items.flatMap((i) => {
        const r = document.getElementById(i.id)?.getBoundingClientRect();
        return r ? [{ id: i.id, top: r.top, bottom: r.bottom }] : []; // sections of other tabs aren't on the page
      });
      const id = pickActive(rects, line, y < 8, y + vh >= sh - 4);
      if (!lock.current && id) setActive(id);
      if (phone.matches && !lock.current) {
        if (y > lastY + 6 && y > 160) setHidden(true);
        else if (y < lastY - 6) setHidden(false);
      } else if (!phone.matches) setHidden(false);
      lastY = y;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(compute);
    };
    const io = new IntersectionObserver(schedule, { rootMargin: `-${Math.round(headerH())}px 0px 0px 0px`, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
    items.forEach((i) => {
      const el = document.getElementById(i.id);
      if (el) io.observe(el);
    });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [items]);

  // Chip row height → --secnav-h (scroll-margin-top for anchors below 1280px).
  useEffect(() => {
    const el = chipNavRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--secnav-h", `${el.offsetParent ? el.offsetHeight : 0}px`);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    set();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", set);
    };
  }, [items.length]);

  // Sliding indicators follow the active item; the active chip scrolls to the centre of the row.
  useLayoutEffect(() => {
    const place = () => {
      // Measure the <li> (positioned, so its offsets are relative to the rail wrapper, across groups).
      const a = railRef.current?.querySelector<HTMLElement>(`[data-id="${active}"]`)?.parentElement;
      setRailPill(a ? { y: a.offsetTop, h: a.offsetHeight } : null);
      const row = rowRef.current;
      const c = row?.querySelector<HTMLElement>(`[data-id="${active}"]`)?.parentElement;
      setRowPill(c ? { x: c.offsetLeft, w: c.offsetWidth, y: c.offsetTop, h: c.offsetHeight } : null);
      if (row && c && Date.now() - rowTouch.current > 900) {
        // The first section: back to the start of the row, so the page links before it (e.g. AI Control Room) show.
        const first = active === items[0]?.id;
        row.scrollTo({ left: first ? 0 : c.offsetLeft - (row.clientWidth - c.offsetWidth) / 2, behavior: reduceMotion() ? "auto" : "smooth" });
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [active, items]);

  // Edge fades on the chip row, only where there are more chips to scroll to.
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const upd = () => {
      const l = row.scrollLeft > 4;
      const r = row.scrollLeft + row.clientWidth < row.scrollWidth - 4;
      setFade(l && r ? "both" : l ? "left" : r ? "right" : "");
    };
    upd();
    row.addEventListener("scroll", upd, { passive: true });
    window.addEventListener("resize", upd);
    return () => {
      row.removeEventListener("scroll", upd);
      window.removeEventListener("resize", upd);
    };
  }, [items]);

  const scrollToSection = useCallback((id: string, push: boolean, instant = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    lock.current = id;
    setActive(id);
    setHidden(false);
    el.querySelector<HTMLElement>("h2, h3")?.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: instant || reduceMotion() ? "auto" : "smooth", block: "start" });
    if (push && location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    // The chosen item stays active (also near the bottom of the page, where the reading line can't reach it)
    // until the person scrolls themselves — wheel, touch, keys or the scrollbar.
    const release = () => {
      lock.current = null;
      for (const ev of USER_SCROLL) window.removeEventListener(ev, release, true);
    };
    setTimeout(() => {
      if (lock.current === id) for (const ev of USER_SCROLL) window.addEventListener(ev, release, { capture: true, once: true });
    }, 0);
  }, []);

  const goTo = useCallback(
    (id: string, push: boolean, instant = false) => {
      if (document.getElementById(id)) return scrollToSection(id, push, instant);
      // Not on the page: on a tabbed page it's in another tab (or the tab is still loading) — open it, then scroll.
      const tab = items.find((i) => i.id === id)?.tab;
      if (!tab) return;
      if (tab !== openTab) router.replace(`${location.pathname}${hrTabQuery(new URLSearchParams(location.search), tab)}#${id}`, { scroll: false });
      whenPresent(id, () => scrollToSection(id, false, instant));
    },
    [items, openTab, router, scrollToSection],
  );

  // Back / forward and an initial #hash.
  useEffect(() => {
    if (!items.length) return;
    const fromHash = (instant: boolean) => {
      const id = decodeURIComponent(location.hash.slice(1));
      if (id && items.some((i) => i.id === id)) goTo(id, false, instant);
    };
    const onPop = () => fromHash(false);
    window.addEventListener("popstate", onPop);
    fromHash(true);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, goTo]);

  // Not enough sections (yet): keep the rail's column (and, while nothing is scanned yet, the chip row's height),
  // so the page doesn't render squeezed and then jump when the sections appear.
  if (items.length < 4) return <SectionNavPlaceholder chips={items.length === 0 && !noChips} />;
  const chips = openTab ? items.filter((i) => i.tab === openTab) : items;
  const groups = tabs && openTab ? tabs.map((t) => ({ label: t.label, current: t.id === openTab, items: items.filter((i) => i.tab === t.id) })) : [{ label: "", current: true, items }];

  const click = (id: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.
    e.preventDefault();
    goTo(id, true);
  };
  const onDown = (e: React.PointerEvent<HTMLAnchorElement>) => {
    press.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.dataset.pressed = "true";
  };
  const onUp = (e: React.PointerEvent<HTMLAnchorElement>) => {
    delete e.currentTarget.dataset.pressed;
  };
  const chipClick = (id: string) => (e: React.MouseEvent) => {
    const p = press.current;
    press.current = null;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
      e.preventDefault(); // it was a swipe, not a tap
      return;
    }
    click(id)(e);
  };
  const pillMove = "transition-[transform,height,width] duration-200 ease-out motion-reduce:transition-none";

  return (
    <>
      {/* Desktop: left rail */}
      <nav aria-label="On this page" className="sticky top-[calc(var(--header-h,64px)+24px)] hidden max-h-[calc(100vh-var(--header-h,64px)-48px)] self-start overflow-y-auto overscroll-contain pr-1 pb-2 xl:block">
        <div className="label mb-2 pl-5">On this page</div>
        <div className="flex">
          <div className="relative mr-2 w-[3px] shrink-0 overflow-hidden rounded-full bg-line" aria-hidden title={`${Math.round(progress * 100)}% through the page`}>
            <div className="absolute inset-0 origin-top bg-accent transition-transform duration-150 ease-out motion-reduce:transition-none" style={{ transform: `scaleY(${progress})` }} />
          </div>
          <div ref={railRef} className="relative min-w-0 flex-1">
            {railPill && (
              <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 rounded-[8px] border-2 border-edge bg-accent-soft ${pillMove}`} style={{ transform: `translateY(${railPill.y}px)`, height: railPill.h, boxShadow: "2px 2px 0 var(--shadow-ink)" }} />
            )}
            {groups.map((g, gi) => (
              <div key={g.label || gi} className={gi ? "mt-3" : ""}>
                {g.label && (
                  <p id={`secnav-g-${gi}`} className={`label mb-1 px-2 text-[11px] ${g.current ? "text-fg" : ""}`}>
                    {g.label}
                    {g.current && <span className="sr-only"> (open tab)</span>}
                  </p>
                )}
                <ul className="space-y-0.5" aria-labelledby={g.label ? `secnav-g-${gi}` : undefined}>
                  {g.items.map((i) => (
                    <li key={i.id} className="relative">
                      <a
                        href={`#${i.id}`}
                        data-id={i.id}
                        onClick={click(i.id)}
                        aria-current={active === i.id ? "location" : undefined}
                        title={i.label !== i.title ? i.title : undefined}
                        className={`flex min-h-9 items-center gap-2 rounded-[8px] border-2 px-2 py-1.5 text-[14px] leading-5 font-semibold transition-colors ${active === i.id ? "border-transparent text-fg" : "border-transparent text-fg-2 hover:border-line hover:bg-raised hover:text-fg"}`}
                      >
                        <span className="min-w-0 flex-1 truncate">{i.label}</span>
                        {i.count != null && <span title={`${i.count} open`} className="num shrink-0 rounded-[6px] border-[1.5px] border-edge bg-raised px-1.5 text-[12px] leading-[18px] text-fg">{i.count}</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </nav>
      {/* Below 1280px: sticky chip row under the header */}
      <nav
        ref={chipNavRef}
        aria-label="On this page"
        data-hidden={hidden || undefined}
        className="secnav-chips sticky top-[var(--header-h,64px)] z-20 -mx-4 mb-6 border-b-[1.5px] border-line bg-bg sm:-mx-6 xl:hidden"
      >
        <ul
          ref={rowRef}
          data-fade={fade || undefined}
          onPointerDown={() => (rowTouch.current = Date.now())}
          onScroll={() => press.current && (rowTouch.current = Date.now())}
          className="chip-row relative flex gap-2 overflow-x-auto px-4 py-1.5 sm:px-6"
        >
          {rowPill && (
            <li aria-hidden className={`pointer-events-none absolute top-0 left-0 rounded-full border-2 border-edge bg-accent-soft ${pillMove}`} style={{ transform: `translate(${rowPill.x}px, ${rowPill.y}px)`, width: rowPill.w, height: rowPill.h }} />
          )}
          {links.map((l) => (
            <li key={l.href} className="relative shrink-0 snap-start md:hidden">
              <Link href={l.href} className="secnav-chip flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] border-edge bg-raised px-3.5 text-[14px] font-semibold text-fg-2">
                {l.label} <ArrowUpRight className="h-4 w-4" aria-hidden />
              </Link>
            </li>
          ))}
          {chips.map((i) => (
            <li key={i.id} className="relative shrink-0 snap-center">
              <a
                href={`#${i.id}`}
                data-id={i.id}
                onClick={chipClick(i.id)}
                onPointerDown={onDown}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onPointerLeave={onUp}
                aria-current={active === i.id ? "location" : undefined}
                title={i.label !== i.title ? i.title : undefined}
                className={`secnav-chip flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] px-3.5 text-[14px] font-semibold ${active === i.id ? "border-transparent text-fg" : "border-edge text-fg-2"}`}
              >
                {i.label}
                {i.count != null && <span className="num rounded-full border-[1.5px] border-edge bg-raised px-1.5 text-[12px] leading-[16px] text-fg">{i.count}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

/** Same footprint as SectionNav: the rail's grid column (xl) and the sticky chip row's height (below xl). */
export function SectionNavPlaceholder({ chips = true }: { chips?: boolean }) {
  return (
    <>
      <div className="hidden xl:block" aria-hidden />
      {chips && (
        <div className="-mx-4 mb-6 border-b-[1.5px] border-line sm:-mx-6 xl:hidden" aria-hidden>
          <div className="flex gap-2 overflow-hidden px-4 py-1.5 sm:px-6">
            {[96, 132, 112].map((w) => (
              <span key={w} className="skeleton h-11 shrink-0 rounded-full" style={{ width: w }} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ guided tour
// HR steps name their tab: the tour opens it before pointing at the section.
const TOURS: Record<"joiner" | "manager" | "hr", { target: string; title: string; text: string; tab?: HrTabId }[]> = {
  joiner: [
    { target: "this-week", title: "Start here every day", text: "The most urgent things for this week. Open a task to see what proves it's done — some need a short knowledge check." },
    { target: "your-90-day-journey", title: "Your whole 90 days", text: "Every activity from pre-joining to Day 90, by phase. Hover or tap a bar for details." },
    { target: "documents-and-learning", title: "Read before the check", text: "Policies and your learning path. A knowledge check unlocks once you've read its documents to the end — take your time, the check is short." },
    { target: "ask-hr", title: "Ask anything, anonymously", text: "No name is stored. The documents answer first; HR answers the rest publicly for everyone." },
  ],
  manager: [
    { target: "who-needs-attention", title: "Who needs you", text: "Joiners with a warning signal, why, and one or two things to do. Every score shows the signals behind it." },
    { target: "approvals", title: "Agents only propose", text: "Reminders, escalations and plan changes wait here. Nothing is sent or changed until you approve." },
    { target: "my-responsibilities", title: "What only you can do", text: "KRAs, buddy calls, shadowing and feedback — plus questions to ask in your next 1:1 after a knowledge check." },
    { target: "waiting-for-your-confirmation", title: "Confirm what happened", text: "When a joiner marks a meeting done, you confirm it so it counts as Verified." },
  ],
  hr: [
    { target: "risks-and-onboarding-health", tab: "overview", title: "Who's at risk, and why", text: "Everyone ranked by health, lowest first. Pick a person to see the signals behind the score." },
    { target: "approvals", tab: "ai", title: "Decide on proposals", text: "Suggestions from the AI agents, most urgent first. Each card says what approving does; you get 10 s to undo. Messages are a demo — not really sent." },
    { target: "anonymous-questions", tab: "feedback", title: "Anonymous questions", text: "What the documents couldn't answer. Your reply joins the public FAQ; recurring questions point to document gaps." },
    { target: "time-slider", tab: "tools", title: "Move through time", text: "Preview another date — in your browser only — and watch every number recompute. Write actions are off while you preview." },
  ],
};

// First visit: three plain bullets per role, then "Show me around" (the tour) or "Got it".
const WELCOME: Record<"joiner" | "manager" | "hr", string[]> = {
  joiner: ["Start with “This week” — it shows what to do next.", "Your 90-day plan, documents and short knowledge checks are below.", "Questions? Ask HR anonymously — no name is kept."],
  manager: ["The top shows who needs you this week, and why.", "The AI suggests reminders and plan changes. Nothing happens until you approve.", "Below: the four things only you can do for each joiner."],
  hr: ["Overview shows who may need support, and why.", "The AI tab holds suggestions waiting for your approval.", "Use the tabs for People, Feedback, AI and Tools."],
};

export function GuidedTour({ role, version }: { role: Role; version: string }) {
  const key = `pravah.tour.${role === "buddy" ? "manager" : role}.v1`;
  const router = useRouter();
  const [step, setStep] = useState<number | null>(null);
  const [welcome, setWelcome] = useState(false);
  const steps = TOURS[role === "buddy" ? "manager" : role].filter((s) => s.tab || typeof document === "undefined" || document.getElementById(s.target));

  // First visit for this role on this browser: start the tour once the page has rendered.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!store(key)) setWelcome(true);
    }, 600);
    const restart = () => {
      setWelcome(false);
      setStep(0);
    };
    window.addEventListener("pravah:tour", restart);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pravah:tour", restart);
    };
  }, [key]);

  const cur = step !== null ? steps[step] : undefined;
  useEffect(() => {
    if (!cur) return;
    let el: HTMLElement | null = null;
    let gone = false;
    const show = () => {
      if (gone) return;
      el = document.getElementById(cur.target);
      if (!el) return;
      el.classList.add("tour-target");
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    };
    const shown = document.querySelector<HTMLElement>("main [data-hr-tabs]")?.dataset.hrTabs;
    if (cur.tab && shown && shown !== cur.tab) router.replace(`${location.pathname}${hrTabQuery(new URLSearchParams(location.search), cur.tab)}`, { scroll: false });
    whenPresent(cur.target, show);
    return () => {
      gone = true;
      el?.classList.remove("tour-target");
    };
  }, [cur, version, router]);

  const done = () => {
    store(key, "done");
    setWelcome(false);
    setStep(null);
  };
  if (welcome) {
    return (
      <div role="dialog" aria-label="Welcome" className="fixed bottom-24 left-4 z-40 w-[min(24rem,calc(100vw-2rem))] rounded-[14px] border-2 border-edge bg-raised p-4 sm:bottom-6" style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}>
        <div className="flex items-start gap-2">
          <Compass className="mt-0.5 h-5 w-5 shrink-0 text-accent-text" aria-hidden />
          <div className="min-w-0 flex-1 text-[19px] leading-[26px] font-bold">Welcome to Pravah</div>
          <button type="button" className="btn btn-sm min-w-10 px-1.5" onClick={done} aria-label="Close the welcome">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-fg-2">
          {WELCOME[role === "buddy" ? "manager" : role].map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" className="btn btn-sm" onClick={done}>
            Got it
          </button>
          <span className="ml-auto" />
          <button type="button" className="btn-primary btn-sm" onClick={() => (setWelcome(false), setStep(0))}>
            Show me around
          </button>
        </div>
      </div>
    );
  }
  if (step === null || !cur) return null;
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
const SLV_LINE = "meta min-h-10 sm:min-h-5";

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
  // Before localStorage is read: keep the line's space, so the page doesn't jump down when it appears — two lines on
  // phones, where the welcome and the update lines wrap (SLV_LINE).
  if (since === null) return <p className={SLV_LINE} aria-hidden>&nbsp;</p>;
  if (!since) return <p className={SLV_LINE}>Welcome — this is your first visit on this browser. The short tour shows you around.</p>;
  const ids = new Set(joinerIds);
  const fresh = snap.events.filter((e) => e.at > since && e.actor !== me.id && e.action !== "seed").filter((e) => {
    const a = (e.after ?? {}) as { employee_id?: string };
    return me.role === "hr" || (a.employee_id ? ids.has(a.employee_id) : ids.has(e.entity_id.split("__")[0]) || e.action.startsWith("anon."));
  });
  const when = timeSince(since);
  if (!fresh.length) return <p className={SLV_LINE}>Since your last visit ({when}): nothing new.</p>;
  return (
    <p className={SLV_LINE}>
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
