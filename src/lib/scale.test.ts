// Demo scale: synthetic, deterministic, separate from the brief data; filters, keyboard moves and the list text.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSeed, DEMO_TODAY, EXPECTED_PROGRESS } from "@/data/seed";
import { buildScale, columnOf, describePerson, fieldLayout, filterPeople, neighbour, NO_FILTERS, SCALE, SCALE_DEPARTMENTS, type ScalePerson } from "./scale";
import { joinerSummary } from "./views";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";

const data = buildScale(DEMO_TODAY);

describe("Demo scale: synthetic and deterministic", () => {
  it("~200 joiners in 8 departments; department cards add up to the people", () => {
    expect(data.people).toHaveLength(SCALE.JOINERS);
    expect(data.departments.map((d) => d.name)).toEqual(SCALE_DEPARTMENTS.map((d) => d.name));
    expect(data.departments).toHaveLength(8);
    const active = data.people.filter((p) => !p.exit);
    expect(data.departments.reduce((s, d) => s + d.joiners, 0)).toBe(active.length);
    expect(data.departments.reduce((s, d) => s + d.earlyExits, 0)).toBe(data.people.length - active.length);
    for (const d of data.departments) {
      const mine = active.filter((p) => p.department === d.name);
      expect(d.bands.on_track + d.bands.watch + d.bands.needs_support).toBe(d.joiners);
      expect(d.overdueMandatory).toBe(mine.reduce((s, p) => s + p.overdueMandatory, 0));
      expect(d.avgProgress).toBe(Math.round(mine.reduce((s, p) => s + p.progress, 0) / mine.length));
    }
    // A spread worth looking at: every band appears, and some early exits.
    for (const b of ["on_track", "watch", "needs_support"] as const) expect(active.filter((p) => p.band === b).length).toBeGreaterThan(5);
    expect(data.people.length - active.length).toBeGreaterThan(0);
  });

  it("same date + seed → identical data (no randomness at runtime, no AI); another seed → different people", () => {
    const again = buildScale(DEMO_TODAY);
    expect(again.people).toEqual(data.people);
    expect(again.departments).toEqual(data.departments);
    expect(buildScale(DEMO_TODAY, SCALE.SEED + 1).people.map((p) => p.name)).not.toEqual(data.people.map((p) => p.name));
    expect(new Set(data.people.map((p) => p.name)).size).toBe(data.people.length);
  });

  it("numbers come from the real rules: each person's progress / health is joinerSummary over their own tasks", () => {
    for (const p of data.people.slice(0, 40)) {
      const s = data.summaries.get(p.id)!;
      expect(p.progress).toBe(s.progress);
      expect(p.score).toBe(s.health.score);
      expect(p.band).toBe(s.health.band);
      expect(p.overdueMandatory).toBe(s.overdueMandatory.length);
      expect(p.day).toBe(s.day);
      expect(s.tasks.length).toBeGreaterThan(10);
    }
  });

  it("the brief data is untouched: same 5 joiners, same 75 / 45 / 90 / 35 / 60, no shared ids or names", async () => {
    const before = JSON.stringify(buildSeed());
    buildScale(DEMO_TODAY);
    const seed = buildSeed();
    expect(JSON.stringify(seed)).toBe(before);
    const snap = await loadSnapshot(memoryStore(freshMemory()));
    for (const [id, want] of Object.entries(EXPECTED_PROGRESS)) expect(joinerSummary(snap, snap.employees.find((e) => e.id === id)!).progress).toBe(want);
    const briefIds = new Set(seed.employees.map((e) => e.id));
    const briefNames = new Set(seed.employees.map((e) => e.name));
    expect(data.people.some((p) => briefIds.has(p.id) || briefNames.has(p.name) || briefNames.has(p.manager))).toBe(false);
    expect(snap.employees.some((e) => e.id.startsWith("scale_"))).toBe(false);
  });

  it("agents, the server and the Control Room never import the demo scale", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !f.endsWith(".test.ts")) files.push(p);
      }
    };
    walk("src");
    const users = files.filter((f) => /from "(@\/lib\/scale|\.\/scale|\.\.\/scale)"/.test(readFileSync(f, "utf8"))).map((f) => f.replace(/\\/g, "/"));
    expect(users).toEqual(["src/components/ScaleView.tsx"]);
  });
});

describe("Demo scale: filters", () => {
  const dept = "Technology";
  const all = filterPeople(data.people, dept, NO_FILTERS);
  it("no filter: every active joiner of the department, early exits never on the field", () => {
    expect(all.length).toBe(data.departments.find((d) => d.name === dept)!.joiners);
    expect(all.every((p) => p.department === dept && !p.exit)).toBe(true);
  });
  it("health, phase, manager and 'needs support only' each narrow the field, and combine", () => {
    const watch = filterPeople(data.people, dept, { ...NO_FILTERS, band: "watch" });
    expect(watch.length).toBeGreaterThan(0);
    expect(watch.every((p) => p.band === "watch")).toBe(true);
    const post = filterPeople(data.people, dept, { ...NO_FILTERS, phase: "post" });
    expect(post.every((p) => p.day > 30)).toBe(true);
    const pre = filterPeople(data.people, dept, { ...NO_FILTERS, phase: "pre" });
    expect(pre.every((p) => p.day < 1)).toBe(true);
    expect(post.length + pre.length + filterPeople(data.people, dept, { ...NO_FILTERS, phase: "onboarding" }).length).toBe(all.length);
    const mgr = all[0].managerId;
    expect(filterPeople(data.people, dept, { ...NO_FILTERS, manager: mgr }).every((p) => p.managerId === mgr)).toBe(true);
    const needs = filterPeople(data.people, dept, { ...NO_FILTERS, needsHelpOnly: true });
    expect(needs.length).toBe(all.filter((p) => p.band === "needs_support").length);
    expect(filterPeople(data.people, dept, { ...NO_FILTERS, needsHelpOnly: true, band: "on_track" })).toEqual([]);
  });
});

describe("Demo scale: people field (layout + keyboard)", () => {
  const people = filterPeople(data.people, "Technology", NO_FILTERS);
  const layout = fieldLayout(people);
  it("one dot per joiner, no two on the same cell; across = journey day, zones in phase order", () => {
    expect(layout.dots).toHaveLength(people.length);
    expect(new Set(layout.dots.map((d) => `${d.col},${d.row}`)).size).toBe(people.length);
    expect(layout.zones.map((z) => z.phase)).toEqual(["pre", "onboarding", "post"]);
    for (const d of layout.dots) expect(d.col).toBe(columnOf(people.find((p) => p.id === d.id)!.day));
    expect(columnOf(-14)).toBe(0);
    expect(columnOf(0)).toBeLessThan(columnOf(1));
    expect(columnOf(30)).toBeLessThan(columnOf(31));
    expect(columnOf(90)).toBe(layout.cols - 1);
  });
  it("needs support is stacked on top of on track in a column (the ones to look at stand out)", () => {
    const fake = (id: string, band: ScalePerson["band"], score: number): ScalePerson => ({ ...people[0], id, day: 40, band, score });
    const l = fieldLayout([fake("a", "on_track", 90), fake("b", "needs_support", 30), fake("c", "watch", 60)]);
    const row = (id: string) => l.dots.find((d) => d.id === id)!.row;
    expect(row("b")).toBeLessThan(row("c"));
    expect(row("c")).toBeLessThan(row("a"));
  });
  it("arrow keys: → / ← to the next / previous column that has a dot, ↑ / ↓ within a column, Home / End", () => {
    const i = 0;
    const right = neighbour(layout, i, "ArrowRight");
    expect(layout.dots[right].col).toBeGreaterThan(layout.dots[i].col);
    expect(neighbour(layout, right, "ArrowLeft")).toBe(layout.dots.findIndex((d) => d.col === layout.dots[i].col && d.row === layout.dots[neighbour(layout, right, "ArrowLeft")].row));
    expect(layout.dots[neighbour(layout, right, "ArrowLeft")].col).toBe(layout.dots[i].col);
    expect(neighbour(layout, 0, "ArrowLeft")).toBe(0); // the edge: stays
    expect(neighbour(layout, layout.dots.length - 1, "ArrowRight")).toBe(layout.dots.length - 1);
    expect(neighbour(layout, 5, "Home")).toBe(0);
    expect(neighbour(layout, 5, "End")).toBe(layout.dots.length - 1);
    const col = layout.dots.findIndex((d, k) => layout.dots.some((e, j) => j !== k && e.col === d.col));
    const down = neighbour(layout, col, "ArrowDown");
    expect(layout.dots[down].col).toBe(layout.dots[col].col);
    expect(layout.dots[down].row).toBeGreaterThan(layout.dots[col].row);
    expect(neighbour(layout, down, "ArrowUp")).toBe(col);
    expect(neighbour(layout, -1, "ArrowRight")).toBe(0); // first key press lands on the first dot
    expect(neighbour(fieldLayout([]), 0, "ArrowRight")).toBe(-1);
    // Walking right from the first dot reaches the last column.
    let k = 0;
    for (let n = 0; n < 60; n++) k = neighbour(layout, k, "ArrowRight");
    expect(layout.dots[k].col).toBe(Math.max(...layout.dots.map((d) => d.col)));
  });
  it("the words for hover, focus and the list: name, day, progress, health and the top reason", () => {
    const struggling = people.find((p) => p.band === "needs_support")!;
    const text = describePerson(struggling);
    expect(text).toContain(struggling.name);
    expect(text).toContain(`Day ${struggling.day}`);
    expect(text).toContain(`${struggling.progress}% done`);
    expect(text).toContain(`Needs support (health ${struggling.score})`);
    expect(text).toContain(struggling.reason!);
    expect(describePerson({ ...struggling, day: -3 })).toContain("joins in 4 days");
  });
});
