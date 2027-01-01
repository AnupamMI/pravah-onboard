// Every in-app link must land somewhere real. Since the sidebar refactor each page shows ONE section at a time, so a
// link can only reach a section through the sidebar navigation (?section=<id>, or an old #<id> that the sidebar
// rewrites), and a same-page #anchor only works for an element in the section already on screen. This collects every
// internal link in the app's source (string and template literals) and the links built at runtime, and fails when a
// target section or id doesn't exist or isn't reachable that way. (A browser crawl of every section checked the same
// by clicking; this keeps it true.)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { slug } from "@/components/ui";
import { approvalsQuery, foundLines, parseJoinerFilter, queueGroups } from "@/lib/agents/plain";
import { nodeHref } from "@/lib/controlRoom";
import { HR_NAV } from "@/lib/hrTabs";
import { JOINER_NAV_ALL } from "@/lib/joinerNav";
import { BUDDY_NAV, MANAGER_NAV } from "@/lib/managerNav";
import { pickSection, resolveSection, viewIds, type NavConfig } from "@/lib/sectionNav";
import { runAgents } from "@/lib/server/agents";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { INSIDE, LEARNS, DIFF_CARDS, HOTSPOT_COPY, ROLES } from "@/lib/landingCopy";

const SRC = join(__dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
const sources = files(SRC).map((p) => ({ file: p.slice(SRC.length + 1).replace(/\\/g, "/"), text: readFileSync(p, "utf8") }));

/** Every element id that exists in the app: literal ids, and the ids Section cards take from their titles. */
const IDS_BY_FILE = new Map<string, Set<string>>();
for (const s of sources) {
  const ids = new Set<string>();
  for (const m of s.text.matchAll(/\bid=["']([a-z][a-z0-9-]*)["']|\bid:\s*["']([a-z][a-z0-9-]*)["']/g)) ids.add(m[1] ?? m[2]);
  for (const m of s.text.matchAll(/<Section\b[^>]*?\btitle=["']([^"']+)["']/g)) ids.add(slug(m[1]));
  for (const m of s.text.matchAll(/<Section\b[^>]*?\bid=["']([a-z][a-z0-9-]*)["']/g)) ids.add(m[1]);
  IDS_BY_FILE.set(s.file, ids);
}
const ALL_IDS = new Set([...IDS_BY_FILE.values()].flatMap((x) => [...x]));

/** A link built in one file and shown next to its target in another (same section on screen). */
const SAME_SECTION: Record<string, string[]> = {
  // The Control Room's core node ("#last-run") sits in the same card as the "Last run" section.
  "lib/controlRoom.ts": ["components/controlRoom/ControlRoom.tsx"],
};
/** Template-built #anchors, allowed only with a reason. */
const DYNAMIC_HASH_OK: Record<string, string> = {
  // The joiner page's own section nav: #<nav item id>, which the sidebar turns into ?section= (resolveSection).
  "components/PageNav.tsx": "the joiner page's section nav links to its own items",
};

const PAGE_NAV: Record<string, NavConfig[]> = { "/hr": [HR_NAV], "/manager": [MANAGER_NAV, BUDDY_NAV], "/joiner": [JOINER_NAV_ALL] };
const HOLE = "\u0000";

type Found = { file: string; link: string };
function collect(): Found[] {
  const out: Found[] = [];
  for (const s of sources) {
    for (const m of s.text.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
      const raw = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, HOLE);
      if (/^\/(hr|manager|joiner)(\/ai)?([?#]|$)/.test(raw) || (/^#[a-z\u0000]/i.test(raw) && !/^#[0-9a-f]{3,8}$/i.test(raw) && !/\s/.test(raw))) out.push({ file: s.file, link: raw });
    }
  }
  return out;
}

/** Why a link can't land, or null when it can. */
function problem(f: Found): string | null {
  const [pathAndQuery, hashRaw = ""] = f.link.split("#");
  const hash = hashRaw;
  if (hash.includes(HOLE)) return DYNAMIC_HASH_OK[f.file] ? null : `#anchor built from a template (${f.link}): a section that isn't on screen can't be scrolled to; link to ?section= instead`;
  const path = pathAndQuery.split("?")[0];
  const query = new URLSearchParams(pathAndQuery.split("?")[1] ?? "");
  const rawSection = query.get("section");
  const section = rawSection && !rawSection.includes(HOLE) ? rawSection : null;

  if (!path) {
    // A same-page #anchor: a sidebar target on some page, or an element shown in the same section.
    if (Object.values(PAGE_NAV).flat().some((cfg) => resolveSection(cfg, hash))) return null;
    const partners = [f.file, ...(SAME_SECTION[f.file] ?? [])];
    if (partners.some((p) => IDS_BY_FILE.get(p)?.has(hash))) return null;
    return ALL_IDS.has(hash) ? `#${hash} exists but in another component: it's not on screen with the link` : `#${hash} doesn't exist`;
  }
  if (path === "/hr/ai") return !hash || ALL_IDS.has(hash) ? null : `#${hash} doesn't exist on /hr/ai`;
  const navs = PAGE_NAV[path];
  if (section && !navs.some((cfg) => resolveSection(cfg, section))) return `section=${section} isn't in the ${path} sidebar`;
  if (hash) {
    if (section) return navs.some((cfg) => viewIds(cfg, resolveSection(cfg, section) ?? "").includes(hash)) ? null : `#${hash} isn't part of section ${section}`;
    if (!navs.some((cfg) => resolveSection(cfg, hash))) return `#${hash} isn't reachable through the ${path} sidebar`;
  }
  return null;
}

describe("every in-app link lands somewhere real", () => {
  const links = collect();
  it("finds the app's links (the collector works)", () => {
    expect(links.length).toBeGreaterThan(40);
    expect(links.map((l) => l.link)).toContain("/hr/ai?as=emp_meera#how-the-agents-learn");
    expect(links.some((l) => l.link.startsWith("/joiner?as=emp_sneha#"))).toBe(true);
  });
  it("no link points at a missing or unreachable section or id", () => {
    expect(links.map((l) => [l, problem(l)] as const).filter(([, p]) => p).map(([l, p]) => `${l.file}: ${l.link} → ${p}`)).toEqual([]);
  });
  it("the checker catches the old dead link (a hash to a section that isn't on screen)", () => {
    expect(problem({ file: "components/Agents.tsx", link: `#approvals-${HOLE}` })).toMatch(/template/);
    expect(problem({ file: "components/Agents.tsx", link: "#approvals-emp_sneha" })).toMatch(/doesn't exist/);
    expect(problem({ file: "components/X.tsx", link: "/hr?as=emp_meera&section=nope" })).toMatch(/isn't in the \/hr sidebar/);
    expect(problem({ file: "components/X.tsx", link: "/joiner?as=emp_sneha#nope" })).toMatch(/isn't reachable/);
    expect(problem({ file: "components/X.tsx", link: "/manager?as=emp_ananya&section=agents#approvals" })).toMatch(/isn't part of section agents/);
  });
  it("landing-page links (What's inside, Pravah learns, the two cards, the hotspots and roles) all land", () => {
    const hrefs = [
      ...INSIDE.map((t) => t.href),
      ...LEARNS.powers.map((p) => p.href),
      LEARNS.link.href,
      ...DIFF_CARDS.map((c) => c.link.href),
      ...Object.values(HOTSPOT_COPY).flatMap((h) => ("href" in h ? [h.href as string] : [])),
      ...ROLES.flatMap((r) => ("href" in r ? [r.href as string] : [])),
    ];
    expect(hrefs.length).toBeGreaterThan(15);
    expect(hrefs.map((link) => [link, problem({ file: "lib/landingCopy.ts", link })]).filter(([, p]) => p)).toEqual([]);
  });
});

describe("links built at runtime", () => {
  const OFFLINE: LlmProvider = { name: "none", model: null, available: false, reason: "off", chat: () => Promise.reject(new Error("off")) };
  it("“See them →” on the board: the Approval queue section, filtered to that joiner (manager and HR)", async () => {
    const store = memoryStore(freshMemory());
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    for (const [who, nav] of [["emp_ananya", MANAGER_NAV], ["emp_meera", HR_NAV]] as const) {
      const me = snap.employees.find((e) => e.id === who)!;
      const lines = foundLines(snap, me);
      for (const l of lines) {
        const ids = l.kind === "joiner" ? (l.suggestions ? [l.joiner.id] : []) : l.withSuggestions;
        if (!ids.length) continue;
        const q = new URLSearchParams(approvalsQuery(new URLSearchParams(`as=${who}&section=agents&type=messages`), ids).slice(1));
        expect(q.get("section"), who).toBe("approvals");
        expect(resolveSection(nav, q.get("section"))).toBe("approvals");
        expect(q.get("type")).toBeNull();
        expect(q.get("as")).toBe(who);
        const filtered = queueGroups(snap, me, null, parseJoinerFilter(q.get("joiner")));
        // Exactly that joiner's suggestions, as many as the board said.
        expect(filtered.groups.map((g) => g.joiner.id).sort(), who).toEqual([...ids].sort());
        expect(filtered.total).toBe(l.suggestions);
      }
    }
    // Sneha (needs support) and Rohan's "small suggestion" on Ananya's board.
    const ananya = snap.employees.find((e) => e.id === "emp_ananya")!;
    const onTrack = foundLines(snap, ananya).find((l) => l.kind === "on_track");
    expect(onTrack && onTrack.kind === "on_track" && onTrack.withSuggestions).toEqual(["emp_rohan"]);
  });
  it("a joiner filter never widens what a person may see", async () => {
    const store = memoryStore(freshMemory());
    await runAgents({ trigger: "demo_reset", actorId: "system" }, store, OFFLINE);
    const snap = await loadSnapshot(store);
    const ananya = snap.employees.find((e) => e.id === "emp_ananya")!;
    // Priya is Rahul's joiner: asking for her on Ananya's queue shows nothing.
    expect(queueGroups(snap, ananya, null, ["emp_priya"]).total).toBe(0);
    expect(parseJoinerFilter("emp_sneha,emp_rohan,emp_sneha")).toEqual(["emp_sneha", "emp_rohan"]);
    expect(parseJoinerFilter("<script>")).toBeNull();
    expect(parseJoinerFilter("")).toBeNull();
  });
  it("the AI Control Room's nodes: each goes to a real HR section (or the Last run card beside it)", () => {
    for (const key of ["core", "risk", "journey", "nudge", "insight", "triage"] as const) {
      const link = nodeHref(key, { id: "emp_meera" });
      expect(problem({ file: "lib/controlRoom.ts", link }), link).toBeNull();
    }
  });
  it("an old #approvals-<joiner> link is rewritten to the filtered section (the queue listens for it)", () => {
    const ui = readFileSync(join(SRC, "components", "Agents.tsx"), "utf8");
    expect(ui).toMatch(/\/\^#approvals-\(\.\+\)\$\/\.exec\(window\.location\.hash\)/);
    expect(ui).toContain("router.replace(`${window.location.pathname}${approvalsQuery(next, [decodeURIComponent(m[1])])}`");
    expect(ui).not.toMatch(/href=\{`#approvals-/);
  });
  it("links to another section use SectionLink (?section=), not a bare #anchor that a refresh would lose", () => {
    for (const f of ["Recommended.tsx", "Readiness.tsx"]) {
      const ui = readFileSync(join(SRC, "components", f), "utf8");
      expect(ui, f).toContain("<SectionLink to=");
      expect(ui, f).not.toMatch(/href="#(your-people|expectations)"/);
    }
    const bare = sources.flatMap((s) => [...s.text.matchAll(/href="#([a-z][a-z0-9-]*)"/g)].map((m) => ({ file: s.file, id: m[1] })));
    // Any bare #anchor left must point at something in its own component (same section), never at a sidebar section.
    for (const b of bare) expect(Object.values(PAGE_NAV).flat().some((cfg) => resolveSection(cfg, b.id)), `${b.file}: #${b.id}`).toBe(false);
  });
  it("an old #section link still opens that section through the sidebar", () => {
    expect(pickSection(MANAGER_NAV, null, null, "#approvals")).toBe("approvals");
    expect(pickSection(JOINER_NAV_ALL, null, null, "#your-people")).toBe("your-people");
  });
});
