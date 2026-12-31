import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { JourneyViews } from "@/components/JourneyMap";
import { TaskRow } from "@/components/TaskList";
import { MiniMap } from "@/components/WorldMap";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import { journeyViews } from "./journeyMap";
import type { Employee, Snapshot } from "./types";

// The game-style map for managers and HR: the same mini-map and full map as the joiner's, opened from the manager's
// joiner card and HR's person panel ("First 90 days"), view-only. The old path map is gone.
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const comp = read("src", "components", "WorldMap.tsx");
const views = read("src", "components", "JourneyMap.tsx");
const f90 = read("src", "components", "FirstNinetyDays.tsx");
const css = read("src", "app", "globals.css");
const ui = read("src", "components", "ui.tsx");

let snap: Snapshot;
let sneha: Employee;
let manager: Employee;
let hr: Employee;
beforeAll(async () => {
  snap = await loadSnapshot(memoryStore(freshMemory()));
  sneha = snap.employees.find((e) => e.id === "emp_sneha")!;
  manager = snap.employees.find((e) => e.id === sneha.manager_id)!;
  hr = snap.employees.find((e) => e.id === "emp_meera")!;
});

describe("managers and HR: where the map appears", () => {
  it("the manager's joiner card and HR's person panel open 'First 90 days' for that joiner", () => {
    expect(read("src", "components", "ManagerDashboard.tsx")).toContain("<FirstNinetyDaysButton snap={snap} viewer={me} joiner={s.joiner}");
    expect(read("src", "components", "HrDashboard.tsx")).toContain("<FirstNinetyDaysButton snap={snap} viewer={me} joiner={current.joiner}");
    expect(f90).toMatch(/<Modal title=\{`\$\{joiner\.name\}'s first 90 days`\}[\s\S]*?<JourneyViews snap=\{snap\} joiner=\{joiner\} viewer=\{viewer\} \/>/);
  });

  it("there, Map | Table opens on the table; the Map tab is the joiner's mini-map (the same component as Home)", () => {
    expect(journeyViews(false)[0]).toBe("table");
    expect(views).toContain('{view === "map" ? <MiniMap snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} /> : <JourneyTable');
    const html = renderToStaticMarkup(createElement(JourneyViews, { snap, joiner: sneha, viewer: manager }));
    expect(html).toContain('aria-selected="true"');
    expect(html).toMatch(/id="journey-view-table"[^>]*aria-selected="true"/);
  });

  it("the mini-map shows that joiner — their region, day, next waypoint and progress — labelled view only", () => {
    for (const viewer of [manager, hr]) {
      const html = renderToStaticMarkup(createElement(MiniMap, { snap, joiner: sneha, viewer }));
      expect(html).toContain("Sneha&#x27;s journey map · view only");
      expect(html).toContain("Sneha is in <span");
      expect(html).toContain("Build Workshop");
      expect(html).toContain("Day 31");
      expect(html).toContain("Business Orientation");
      expect(html).toContain("aria-label=\"Press M or click to open map — Sneha&#x27;s journey map. Sneha is in Build Workshop, Day 31, 35% done.\"");
    }
    // The joiner still sees "you".
    const own = renderToStaticMarkup(createElement(MiniMap, { snap, joiner: sneha, viewer: sneha }));
    expect(own).toContain("Your journey map");
    expect(own).not.toContain("view only");
  });

  it("the full map names the joiner instead of 'you', with a View only chip", () => {
    expect(comp).toContain('const hereLabel = self ? "You are here" : `${joiner.name.split(" ")[0]} is here`;');
    expect(comp).toContain('{!self && <span className="chip bg-neutral-soft" data-view-only>View only</span>}');
  });
});

describe("managers and HR: view-only", () => {
  it("nothing in the map writes: no API calls or actions, and tasks open read-only for anyone but the joiner", () => {
    expect(comp).not.toMatch(/fetch\(|\/api\/|useActions|mutate|router\.(push|replace)/);
    expect(comp).toContain("<TaskRow task={task} snap={snap} me={viewer} onOpenDoc={onOpenDoc} defaultOpen readOnly={!self} />");
  });

  it("a read-only task shows its details but no controls", () => {
    const task = snap.tasks.find((t) => t.id === "emp_sneha__kra")!;
    const ro = renderToStaticMarkup(createElement("ul", null, createElement(TaskRow, { task, snap, me: manager, defaultOpen: true, readOnly: true })));
    expect(ro).toContain("data-read-only");
    expect(ro).toContain("View only here. To update it, use Sneha&#x27;s tasks on your dashboard.");
    expect(ro).toContain(task.title.replace(/&/g, "&amp;"));
    expect(ro).not.toMatch(/Draft with AI/);
    // Without readOnly the row mounts controls that write (they need the app's data actions); read-only, it renders
    // with no data provider at all — nothing in it can change data.
    expect(() => renderToStaticMarkup(createElement("ul", null, createElement(TaskRow, { task, snap, me: manager, defaultOpen: true })))).toThrow("useData outside DataProvider");
  });

  it("popovers and the task still open above the map, which opens above the 'First 90 days' window", () => {
    expect(comp).toContain('className="world-map fixed inset-0 z-[55] flex flex-col bg-bg"');
    expect(ui).toContain('<div className={`fixed inset-0 ${layer} flex');
    expect(ui).toContain('layer = "z-50"');
    expect(comp).toContain('<Modal title={task.title} onClose={() => setTaskId(null)} layer="z-[58]">');
    expect(css).toMatch(/\.tip-content \{\s*z-index: 57;/);
    expect(css).toMatch(/\.pop-content \{\s*z-index: 57;/);
    // Esc closes only the top layer: the task over the map, then the map, then "First 90 days".
    expect(ui).toContain('const onKey = (e: KeyboardEvent) => e.key === "Escape" && MODAL_STACK[MODAL_STACK.length - 1] === id.current && onClose();');
    expect(ui).toContain("MODAL_STACK.push(me);");
    // Esc closes only the map, not the window under it.
    expect(comp).toMatch(/e\.preventDefault\(\);\s*\/\/ Only the map closes[^\n]*\n\s*e\.stopPropagation\(\);\s*onClose\(\);/);
  });
});

describe("the old path map is gone", () => {
  it("no path-map component, layout helpers or box animation left", () => {
    expect(views).not.toMatch(/export function JourneyMap\(|function StopButton|function BoxButton|function NodeCaption|data-map-root|data-here-marker/);
    const lib = read("src", "lib", "journeyMap.ts");
    expect(lib).not.toMatch(/desktopPoints|mobilePoints|herePoint|edgeAlign|pathThrough|mapMotion|DESKTOP|MOBILE/);
    expect(css).not.toContain(".box-open");
  });
});
