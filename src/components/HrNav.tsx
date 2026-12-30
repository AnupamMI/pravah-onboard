"use client";
// HR navigation: ONE left sidebar for the whole HR page. Five groups (Overview, People, Feedback, AI, Tools) as an
// accordion — one open at a time, the group of the section on screen stays open — and the page shows only the chosen
// section (/hr?section=meetings, src/lib/hrTabs.ts). Below 1280px (and in /demo panes) the same list opens from a
// "Sections" button as a slide-in drawer. Keyboard: ↑ / ↓ / Home / End move through the items, Enter or Space opens.
import { ArrowUpRight, ChevronDown, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { queueFor } from "@/lib/agents/view";
import { HR_TABS, hrSectionQuery, moveFocus, nextOpenGroup, pickHrSection, tabOfSection, type HrTabId } from "@/lib/hrTabs";
import { upcoming, visibleMeetings } from "@/lib/meetings";
import { visibleJoiners } from "@/lib/permissions";
import { shortLabel } from "@/lib/scrollspy";
import type { Employee, Snapshot } from "@/lib/types";
import { canVerify } from "@/lib/verification";
import { warmGroup } from "./hr/tabImports";
import { Collapse } from "./ui";

const AI_ROOM = "/hr/ai";

/** The section on screen: ?section=, else an old #hash or ?tab= link (read once, on the client), else the default. */
export function useHrSection(): string {
  const params = useSearchParams();
  const [hash] = useState(() => (typeof window === "undefined" ? "" : window.location.hash));
  return pickHrSection(params.get("section"), params.get("tab"), hash);
}

/** Badges next to sub-items: the counts the page already shows (approval queue, things to confirm, upcoming meetings),
 *  from the data; a section on the page with its own data-count (e.g. Joiner Circle's flagged posts) wins. */
function useCounts(snap: Snapshot | null, me: Employee | null): Record<string, number> {
  const [dom, setDom] = useState<Record<string, number>>({});
  useEffect(() => {
    let sig = "";
    const read = () => {
      const next: Record<string, number> = {};
      for (const el of document.querySelectorAll<HTMLElement>("main [data-section][data-count]")) next[el.id] = Number(el.dataset.count);
      const n = JSON.stringify(next);
      if (n !== sig) {
        sig = n;
        setDom(next);
      }
    };
    const t = setTimeout(read, 0);
    let deb: ReturnType<typeof setTimeout> | undefined;
    const main = document.querySelector("main");
    const mo = new MutationObserver(() => {
      clearTimeout(deb);
      deb = setTimeout(read, 250);
    });
    if (main) mo.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-count"] });
    return () => {
      clearTimeout(t);
      clearTimeout(deb);
      mo.disconnect();
    };
  }, []);
  return useMemo(() => {
    const out: Record<string, number> = {};
    if (snap && me) {
      out.approvals = queueFor(snap, me).length;
      const mine = new Set(visibleJoiners(me, snap.employees).map((j) => j.id));
      out["waiting-for-your-confirmation"] = snap.tasks.filter((t) => t.status === "awaiting_verification" && mine.has(t.employee_id) && canVerify(me, t)).length;
      out.meetings = upcoming(visibleMeetings(snap, me.id), snap.today).length;
    }
    return { ...out, ...dom };
  }, [snap, me, dom]);
}

export function HrNav({ snap, me, compact = false }: { snap: Snapshot | null; me: Employee | null; compact?: boolean }) {
  const section = useHrSection();
  const counts = useCounts(snap, me);
  return (
    <>
      {!compact && (
        <nav aria-label="HR sections" className="sticky top-[calc(var(--header-h,64px)+24px)] hidden max-h-[calc(100vh-var(--header-h,64px)-48px)] self-start overflow-y-auto overscroll-contain pr-1 pb-2 xl:block">
          <Groups idPrefix="rail" section={section} counts={counts} />
        </nav>
      )}
      <Drawer section={section} counts={counts} me={me} compact={compact} />
    </>
  );
}

function Groups({ idPrefix, section, counts, onPick }: { idPrefix: string; section: string; counts: Record<string, number>; onPick?: (id: string) => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const active = tabOfSection(section) ?? "overview";
  // The open group follows the section on screen; a heading click opens another group (one at a time).
  const [state, setState] = useState<{ open: HrTabId; for: string }>({ open: active, for: section });
  const open = state.for === section ? state.open : active;
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-navitem]") ?? [])].filter((el) => !el.closest("[inert]"));
    if (e.key === " " && (e.target as HTMLElement).tagName === "A") {
      e.preventDefault(); // Space opens a link too (Enter already does)
      (e.target as HTMLElement).click();
      return;
    }
    const next = moveFocus(Math.max(0, items.indexOf(document.activeElement as HTMLElement)), e.key, items.length);
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  };

  return (
    <div ref={listRef} onKeyDown={onKeyDown} className="space-y-1.5">
      {HR_TABS.map((g) => {
        const isOpen = open === g.id;
        const isActive = active === g.id;
        const headingId = `${idPrefix}-g-${g.id}`;
        const panelId = `${idPrefix}-p-${g.id}`;
        return (
          <div key={g.id}>
            <button
              type="button"
              id={headingId}
              data-navitem
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => setState({ open: nextOpenGroup(open, g.id, active), for: section })}
              onMouseEnter={() => warmGroup(g.id)}
              onFocus={() => warmGroup(g.id)}
              className={`flex min-h-11 w-full items-center gap-2 rounded-[10px] border-2 px-3 text-left text-[15px] font-bold transition-colors ${isActive ? "border-edge bg-raised text-fg" : "border-transparent text-fg-2 hover:border-line hover:bg-raised hover:text-fg"}`}
              style={isActive ? { boxShadow: "2px 2px 0 var(--shadow-ink)" } : undefined}
            >
              <span className="min-w-0 flex-1 truncate">{g.label}</span>
              {isActive && <span className="sr-only"> (current)</span>}
              <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`} aria-hidden />
            </button>
            <Collapse open={isOpen}>
              <ul id={panelId} aria-labelledby={headingId} className="mt-1 mb-1 ml-3 space-y-0.5 border-l-2 border-line pl-2">
                {g.sections.map((s) => {
                  const on = s.id === section;
                  const label = shortLabel(s.title);
                  const n = counts[s.id];
                  return (
                    <li key={s.id}>
                      <Link
                        href={`${pathname}${hrSectionQuery(new URLSearchParams(params.toString()), s.id)}`}
                        scroll={false}
                        data-navitem
                        aria-current={on ? "page" : undefined}
                        title={label !== s.title ? s.title : undefined}
                        onClick={() => onPick?.(s.id)}
                        className={`flex min-h-10 items-center gap-2 rounded-[8px] border-2 px-2 py-1.5 text-[14px] leading-5 font-semibold transition-colors ${on ? "border-edge bg-accent-soft text-fg" : "border-transparent text-fg-2 hover:border-line hover:bg-raised hover:text-fg"}`}
                        style={on ? { boxShadow: "2px 2px 0 var(--shadow-ink)" } : undefined}
                      >
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        {n > 0 && (
                          <span className="num shrink-0 rounded-[6px] border-[1.5px] border-edge bg-raised px-1.5 text-[12px] leading-[18px] text-fg">
                            {n}
                            <span className="sr-only"> open</span>
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Collapse>
          </div>
        );
      })}
    </div>
  );
}

/** Below 1280px (always in /demo panes): a sticky "Sections" bar; the button opens the list as a slide-in drawer. */
function Drawer({ section, counts, me, compact }: { section: string; counts: Record<string, number>; me: Employee | null; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const group = HR_TABS.find((t) => t.id === (tabOfSection(section) ?? "overview"))!;
  const title = group.sections.find((s) => s.id === section)?.title ?? "";

  // The bar's height → --secnav-h (anchors and headings clear it when the page scrolls).
  useEffect(() => {
    const el = bar.current;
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
  }, []);

  // Open: focus moves into the drawer, the page behind doesn't scroll, Esc closes, Tab stays inside.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? panel.current?.querySelector<HTMLElement>("button, a");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const focusable = [...panel.current.querySelectorAll<HTMLElement>("button, a")].filter((el) => !el.closest("[inert]"));
      const [a, z] = [focusable[0], focusable[focusable.length - 1]];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z?.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = (picked: string | null) => {
    setOpen(false);
    if (!picked) return trigger.current?.focus();
    // After picking a section: focus its heading once it's on the page, so reading continues there.
    const start = Date.now();
    const tick = () => {
      const h = document.getElementById(picked)?.querySelector<HTMLElement>("h2, h3");
      if (h) h.focus({ preventScroll: true });
      else if (Date.now() - start < 4000) setTimeout(tick, 60);
    };
    setTimeout(tick, 0);
  };

  return (
    <>
      <div ref={bar} className={`sticky top-[var(--header-h,64px)] z-20 -mx-4 mb-6 border-b-[1.5px] border-line bg-bg px-4 py-2 sm:-mx-6 sm:px-6 ${compact ? "" : "xl:hidden"}`}>
        <button ref={trigger} type="button" className="btn btn-sm max-w-full" aria-expanded={open} aria-controls="hr-drawer" onClick={() => setOpen(true)}>
          <Menu className="h-4 w-4 shrink-0" aria-hidden />
          <span className="shrink-0">Sections</span>
          <span className="min-w-0 truncate font-normal text-fg-2">
            · {group.label} › {shortLabel(title)}
          </span>
        </button>
      </div>
      <div className={`fixed inset-0 z-50 ${open ? "" : "pointer-events-none"}`} inert={!open}>
        <div className={`absolute inset-0 bg-ink/40 transition-opacity duration-200 motion-reduce:transition-none ${open ? "opacity-100" : "opacity-0"}`} onClick={() => close(null)} aria-hidden />
        <div
          ref={panel}
          id="hr-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hr-drawer-title"
          className={`absolute inset-y-0 left-0 flex w-[min(20rem,88vw)] flex-col border-r-2 border-edge bg-surface transition-transform duration-200 ease-out motion-reduce:transition-none ${open ? "translate-x-0" : "-translate-x-full"}`}
          style={{ boxShadow: "4px 0 0 var(--shadow-ink)" }}
        >
          <div className="flex items-center gap-2 border-b-2 border-edge px-4 py-3">
            <h2 id="hr-drawer-title" className="flex-1 font-display text-[19px] font-bold">
              HR sections
            </h2>
            <button type="button" className="btn btn-sm min-w-10 px-1.5" onClick={() => close(null)} aria-label="Close the sections menu">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <nav aria-label="HR sections" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {me?.role === "hr" && (
              // Phones have no top nav: the AI Control Room is the first link here.
              <Link href={`${AI_ROOM}?as=${me.id}`} className="mb-3 flex min-h-11 items-center gap-2 rounded-[10px] border-2 border-edge bg-raised px-3 text-[15px] font-bold md:hidden">
                <span className="flex-1">AI Control Room</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden />
              </Link>
            )}
            <Groups idPrefix="drawer" section={section} counts={counts} onPick={(id) => close(id)} />
          </nav>
        </div>
      </div>
    </>
  );
}
