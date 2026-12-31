// Sidebar navigation shared by the HR and manager pages: groups of sections, ONE section on screen at a time
// (?section=meetings). Old links still work: ?tab=<group> (→ that group's first section) and #section (→ that section).
// The page-specific lists live in src/lib/hrTabs.ts and src/lib/managerNav.ts; the sidebar is
// src/components/SectionSidebar.tsx.
import { shortLabel } from "./scrollspy";

export type NavSection = { id: string; title: string; /** sidebar label; defaults to the short label of the title */ label?: string };
export type NavGroup<G extends string = string> = { id: G; label: string; sections: NavSection[] };
export type NavConfig = {
  /** "HR", "Manager", "Buddy": names the sidebar ("HR sections") and the drawer. */
  name: string;
  groups: NavGroup[];
  /** What the page shows with no section in the URL. */
  defaultSection: string;
  /** Optional (the joiner page): a nav item that shows several pieces together — item id → the element ids shown with
   *  it. Each of those ids also works as a link to the item (#this-week → Today), so old anchors keep working. */
  views?: Record<string, string[]>;
};

export const sectionIds = (groups: NavGroup[]) => groups.flatMap((g) => g.sections.map((s) => s.id));
export const groupOfSection = (groups: NavGroup[], id: string) => groups.find((g) => g.sections.some((s) => s.id === id)) ?? null;
export const findSection = (groups: NavGroup[], id: string) => groups.flatMap((g) => g.sections).find((s) => s.id === id) ?? null;
export const sectionLabel = (s: NavSection) => s.label ?? shortLabel(s.title);

export function parseSection(groups: NavGroup[], v: string | null | undefined): string | null {
  return v && sectionIds(groups).includes(v) ? v : null;
}

/** The nav item for an id: the item itself, or the item whose view includes it (cfg.views); null if none. */
export function resolveSection(cfg: Pick<NavConfig, "groups" | "views">, v: string | null | undefined): string | null {
  const direct = parseSection(cfg.groups, v);
  if (direct || !v) return direct;
  const owner = Object.entries(cfg.views ?? {}).find(([, ids]) => ids.includes(v))?.[0];
  return parseSection(cfg.groups, owner);
}

/** Every element id an item shows: its own, plus its view's. */
export const viewIds = (cfg: Pick<NavConfig, "views">, id: string): string[] => [id, ...(cfg.views?.[id] ?? [])];

const hashId = (hash: string) => {
  try {
    return decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return "";
  }
};

/** ?section= wins; then an old #hash section; then an old ?tab= (its first section); otherwise the default. */
export function pickSection(cfg: NavConfig, section: string | null, tab: string | null, hash: string): string {
  const group = cfg.groups.find((g) => g.id === tab);
  return resolveSection(cfg, section) ?? resolveSection(cfg, hashId(hash)) ?? group?.sections[0]?.id ?? cfg.defaultSection;
}

/** True when the URL still uses an old form (?tab= or a #section) and should be rewritten to ?section=. */
export function isLegacyUrl(groups: NavGroup[], params: URLSearchParams, hash: string, views?: NavConfig["views"]): boolean {
  const section = params.get("section");
  // ?section=<an id inside a view> (e.g. this-week) is rewritten to its item (today) too.
  if (section && !parseSection(groups, section) && resolveSection({ groups, views }, section)) return true;
  return params.has("tab") || (!section && !!resolveSection({ groups, views }, hashId(hash)));
}

/** The query string for a section, keeping the other parameters (?as=, ?health=, ?type=…) and dropping ?tab=. */
export function sectionQuery(params: URLSearchParams, section: string): string {
  const next = new URLSearchParams(params.toString());
  next.delete("tab");
  next.set("section", section);
  return `?${next.toString()}`;
}

/** Accordion: clicking a group heading opens it (only one open at a time). Clicking the open group closes it — except
 *  the group of the section on screen, which stays open; closing another group falls back to that active group. */
export function nextOpenGroup<G extends string>(open: G | null, clicked: G, active: G): G {
  return clicked !== open ? clicked : active;
}

/** Arrow-key movement through the sidebar's visible items (wraps around); Home / End jump to the ends. */
export function moveFocus(index: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** CSS that shows ONE section inside [data-one="<id>"]: every other section card (and any wrapper that doesn't hold it)
 *  is hidden, and the wrappers around it lose their grid columns, so it gets the full width. Pieces that belong with
 *  a section (e.g. the headline numbers with the default section) carry data-with="<section id>"; a loading skeleton
 *  carries data-one-loading. (:has() looks only inside an element, so the section itself, as a direct child, is
 *  excluded by its id.) */
export function oneSectionCss(id: string, also: string[] = []): string {
  const s = `[data-one="${id}"]`;
  const ids = [id, ...also];
  const keep = ids.map((x) => `:not(#${x}):not(:has(#${x}))`).join("");
  const css = [
    `${s} > ${keep}:not([data-with~="${id}"]):not([data-one-loading]){display:none!important}`,
    `${s} [data-section]${ids.map((x) => `:not(#${x})`).join("")}{display:none!important}`,
    `${s} ${ids.map((x) => `:has(#${x}):not([data-section])`).join(", " + s + " ")}{display:block!important}`,
  ];
  // A calm empty state ([data-fallback="<id>"]) shows only while none of the view's pieces is on the page (a card that
  // has nothing to show renders nothing).
  if (also.length) css.push(`${s}:has(${ids.map((x) => `#${x}`).join(", ")}) [data-fallback="${id}"]{display:none!important}`);
  else css.push(`${s}:has(#${id}) [data-fallback="${id}"]{display:none!important}`);
  return css.join("\n");
}
