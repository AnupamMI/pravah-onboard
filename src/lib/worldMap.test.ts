import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIVITY_KEYS } from "@/data/plan";
import { DEMO_TODAY } from "@/data/constants";
import { freshMemory } from "@/lib/server/store";
import { trapFocus } from "./focusTrap";
import { boxState, hereAfter, MAP_BOXES, MAP_STAGES, STOP_LABEL, stopState } from "./journeyMap";
import { journeyDay } from "./dates";
import { journeyRows, type JourneyRow } from "./journeyView";
import { pickNextObjective } from "./nextObjective";
import { isOverdue } from "./rules";
import type { Employee, Task, TemplateActivity } from "./types";
import {
  centreOn,
  clampView,
  edgePoint,
  foggedRegions,
  insideBox,
  isMapKey,
  isTypingTarget,
  mapObjective,
  MINI,
  miniCrop,
  NODE_POINTS,
  NODE_XY,
  nodeId,
  NODES,
  playerPoint,
  playerRegion,
  questLog,
  REGIONS,
  ROAD,
  roadPath,
  routePoints,
  stepNode,
  WORLD,
  zoomAt,
  zoomLimits,
} from "./worldMap";

// The game-style journey map: the config (src/lib/worldMap.ts) and the component (src/components/WorldMap.tsx).
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
const comp = read("src", "components", "WorldMap.tsx");
const css = read("src", "app", "globals.css");
const mapCss = css.slice(css.indexOf("the game-style journey map"));

const mem = freshMemory();
const employees = mem.employees as unknown as Employee[];
const tasks = mem.tasks as unknown as Task[];
const activities = mem.template_activities as unknown as TemplateActivity[];
const sneha = employees.find((e) => e.id === "emp_sneha")!;
const snehaTasks = tasks.filter((t) => t.employee_id === sneha.id);
const rows = journeyRows(sneha, tasks, activities, DEMO_TODAY);
const day = journeyDay(sneha.joining_date!, DEMO_TODAY);
const at = hereAfter(NODES, rows, day);
const indexOf = (key: string) => NODES.findIndex((n) => n.kind === "stop" && n.key === key);

describe("world map: coordinates", () => {
  it("every one of the 22 stops, the 4 chests and the finish has a spot on the picture, in path order", () => {
    expect(NODES).toHaveLength(27);
    const stops = NODES.filter((n) => n.kind === "stop").map((n) => nodeId(n));
    expect(stops).toEqual([...ACTIVITY_KEYS]);
    expect(stops).toHaveLength(22);
    expect(NODES.filter((n) => n.kind === "box").map(nodeId)).toEqual(["box-pre", "box-d30", "box-d45", "box-d90"]);
    expect(Object.keys(NODE_XY).sort()).toEqual(NODES.map(nodeId).sort());
    for (const p of NODE_POINTS) {
      expect(p.x).toBeGreaterThan(40);
      expect(p.x).toBeLessThan(WORLD.W - 40);
      expect(p.y).toBeGreaterThan(40);
      expect(p.y).toBeLessThan(WORLD.H - 40);
    }
  });

  it("no two stops sit on top of each other (at least 44 picture pixels apart)", () => {
    for (let i = 0; i < NODE_POINTS.length; i++)
      for (let j = i + 1; j < NODE_POINTS.length; j++) {
        const d = Math.hypot(NODE_POINTS[i].x - NODE_POINTS[j].x, NODE_POINTS[i].y - NODE_POINTS[j].y);
        expect(d, `${nodeId(NODES[i])} ↔ ${nodeId(NODES[j])}`).toBeGreaterThanOrEqual(44);
      }
  });

  it("the road is drawn by code through every node, from the first stop to the finish", () => {
    const first = NODE_POINTS[0];
    const last = NODE_POINTS[NODE_POINTS.length - 1];
    expect(ROAD.startsWith(`M ${first.x} ${first.y}`)).toBe(true);
    expect(ROAD.endsWith(`${last.x} ${last.y}`)).toBe(true);
    expect(ROAD.match(/ C /g)).toHaveLength(NODE_POINTS.length - 1);
    expect(roadPath([])).toBe("");
  });

  it("the four regions, labelled, each with its landmark, in the plan's stage order", () => {
    expect(REGIONS.map((r) => [r.id, r.label])).toEqual([
      ["pre", "Pre-joining Camp"],
      ["m1", "Understand & Connect Town"],
      ["m2", "Build Workshop"],
      ["m3", "Contribute Summit"],
    ]);
    expect(REGIONS.map((r) => r.id)).toEqual(MAP_STAGES.map((s) => s.id));
    expect(REGIONS.map((r) => r.landmark)).toEqual(["/map/map-camp.webp", "/map/map-town.webp", "/map/map-workshop.webp", "/map/map-summit.webp"]);
    for (const r of REGIONS) expect(r.id === "pre" ? r.fog.length === 0 : r.fog.length > 0).toBe(true);
  });

  it("the pictures are in public/map, web-sized", () => {
    const sizes: Record<string, number> = { "map-world": 260, "map-world-small": 90, "map-camp": 20, "map-town": 20, "map-workshop": 20, "map-summit": 20, "chest-closed": 12, "chest-open": 12, "player-pin": 12 };
    for (const [f, kb] of Object.entries(sizes)) {
      const size = statSync(join(process.cwd(), "public", "map", `${f}.webp`)).size;
      expect(size, f).toBeGreaterThan(1000);
      expect(size, f).toBeLessThan(kb * 1024);
      expect(readFileSync(join(process.cwd(), "public", "map", `${f}.webp`)).subarray(8, 12).toString()).toBe("WEBP");
    }
  });
});

describe("world map: status, player and route", () => {
  const row = (status: Partial<JourneyRow["status"]>, start: string | null = "2026-12-01"): Pick<JourneyRow, "status" | "start_date"> => ({ status: { kind: "not_started", label: "", verified: false, overdue: false, awaiting: false, ...status }, start_date: start });
  it("each stop shows its real status (the existing rule)", () => {
    expect(stopState(row({ kind: "completed", verified: true }), DEMO_TODAY)).toBe("verified");
    expect(stopState(row({ kind: "completed" }), DEMO_TODAY)).toBe("completed");
    expect(stopState(row({ kind: "in_progress" }), DEMO_TODAY)).toBe("in_progress");
    expect(stopState(row({ kind: "in_progress", overdue: true }), DEMO_TODAY)).toBe("overdue");
    expect(stopState(row({}), DEMO_TODAY)).toBe("not_started");
    expect(stopState(row({}, "2027-02-01"), DEMO_TODAY)).toBe("ahead");
    expect(STOP_LABEL.ahead).toBe("Coming up");
    expect(comp).toContain("const state = stopState(row, today);");
    expect(comp).toContain("data-state={state}");
    expect(comp).toContain("<StopDetails row={row} state={state}"); // the same popover as the old map
  });

  it("the pin stands at the joiner's day: Sneha (Day 31) just past the 30-day survey", () => {
    expect(day).toBe(31);
    expect(nodeId(NODES[at])).toBe("survey30");
    const pin = playerPoint(at);
    const a = NODE_XY.survey30;
    const b = NODE_XY.skip_level;
    expect(pin).toEqual({ x: Math.round(a.x + (b.x - a.x) / 3), y: Math.round(a.y + (b.y - a.y) / 3) });
    expect(playerPoint(-1).x).toBeLessThan(NODE_POINTS[0].x);
    expect(playerRegion(at)).toBe("m2");
  });

  it("the route runs from the pin to the next objective — the same pick as Home", () => {
    const home = pickNextObjective(snehaTasks, DEMO_TODAY)!;
    const obj = mapObjective(snehaTasks, DEMO_TODAY);
    expect(obj.pick!.task.id).toBe(home.task.id);
    expect(obj.key).toBe("business_orientation");
    expect(obj.index).toBe(indexOf("business_orientation"));
    // Behind her on the road: it goes back along the road, stop by stop.
    const route = routePoints(at, obj.index);
    expect(route[0]).toEqual(playerPoint(at));
    expect(route[route.length - 1]).toEqual(NODE_XY.business_orientation);
    expect(route).toHaveLength(1 + (at - obj.index + 1));
    // Ahead: forwards from the next node.
    const ahead = routePoints(3, 6);
    expect(ahead).toEqual([playerPoint(3), NODE_POINTS[4], NODE_POINTS[5], NODE_POINTS[6]]);
    expect(routePoints(3, -1)).toEqual([]);
  });

  it("a next objective with no stop (a department's own task) is named, but has no route", () => {
    const t = { ...snehaTasks[0], id: "emp_x__cs_product", status: "not_started", due_date: "2026-12-01", start_date: "2026-11-20", mandatory: true } as Task;
    const obj = mapObjective([t], DEMO_TODAY);
    expect(obj.pick?.task.id).toBe("emp_x__cs_product");
    expect([obj.key, obj.index]).toEqual([null, -1]);
    expect(comp).toContain("This one isn&apos;t a stop on the map.");
  });
});

describe("world map: fog of war", () => {
  it("regions after the player's are fogged, clearing as the joiner moves on", () => {
    expect(foggedRegions(-1)).toEqual(["m1", "m2", "m3"]); // before the first stop
    expect(foggedRegions(indexOf("readiness"))).toEqual(["m1", "m2", "m3"]); // still in the camp
    expect(foggedRegions(indexOf("welcome_essentials"))).toEqual(["m2", "m3"]);
    expect(foggedRegions(at)).toEqual(["m3"]); // Sneha, Day 31
    expect(foggedRegions(indexOf("milestone90"))).toEqual([]);
  });

  it("drawn as soft, blurred mist over the region, under the stops (which dim)", () => {
    expect(comp).toContain('<feGaussianBlur stdDeviation="26" />');
    expect(comp).toMatch(/REGIONS\.filter\(\(r\) => data\.fogged\.includes\(r\.id\)\)/);
    expect(comp).toContain('className={`world-marker absolute ${fogged ? "opacity-60" : ""}`}');
  });
});

describe("world map: mystery chests", () => {
  it("the same four milestones and unlock rules: open only when every activity up to it is done", () => {
    expect(MAP_BOXES.map((b) => [b.id, b.after])).toEqual([
      ["pre", "readiness"],
      ["d30", "go_live"],
      ["d45", "skip_level"],
      ["d90", "milestone90"],
    ]);
    const done = (keys: readonly string[]) => keys.map((k) => ({ key: k, title: k, status: { kind: "completed" } })) as Pick<JourneyRow, "key" | "title" | "status">[];
    const pre = MAP_BOXES[0];
    expect(boxState(pre, done(pre.requires)).open).toBe(true);
    const oneLeft = done(pre.requires).map((r, i) => (i === 2 ? { ...r, status: { kind: "in_progress" } } : r)) as Pick<JourneyRow, "key" | "title" | "status">[];
    expect(boxState(pre, oneLeft)).toEqual({ open: false, missing: [pre.requires[2]] });
    // Sneha: all four still closed (overdue steps in each milestone).
    expect(MAP_BOXES.map((b) => boxState(b, rows).open)).toEqual([false, false, false, false]);
  });

  it("closed and open chests use their pictures and the same rewards popover", () => {
    expect(comp).toContain("src={open ? CHEST_IMG.open : CHEST_IMG.closed}");
    expect(comp).toContain("<BoxDetails box={box} open={open} missing={missing} snap={snap} joiner={joiner} />");
    expect(comp).toContain("const { open, missing } = boxState(box, data.rows);");
  });
});

describe("world map: quest log", () => {
  const q = questLog(rows, DEMO_TODAY);
  it("overdue first (oldest due first), then this week, then coming up; done steps left out", () => {
    expect(q.overdue.length).toBeGreaterThan(0);
    expect(q.overdue.every((x) => x.state === "overdue")).toBe(true);
    const dues = q.overdue.map((x) => x.due!);
    expect(dues).toEqual([...dues].sort());
    expect(q.overdue[0].title).toBe("Manager & Buddy Calls");
    expect(q.coming.map((x) => x.key)).toEqual(["skip_level", "milestone90", "survey90"]);
    const all = [...q.overdue, ...q.week, ...q.coming];
    expect(all.some((x) => x.state === "completed" || x.state === "verified")).toBe(false);
    expect(new Set(all.map((x) => x.key)).size).toBe(all.length);
  });

  it("adds up with Home: map overdue + overdue tasks that aren't stops = the Overdue chip", () => {
    const homeOverdue = snehaTasks.filter((t) => isOverdue(t, DEMO_TODAY)).length;
    expect(homeOverdue).toBe(14);
    expect(q.overdue.length).toBe(11);
    expect(comp).toContain("offMapOverdue: tasks.filter((t) => isOverdue(t, snap.today)).length - questLog(rows, snap.today).overdue.length");
    expect(comp).toContain("more overdue");
  });

  it("clicking an objective flies the map to its stop and focuses it", () => {
    expect(comp).toContain("onPick={(q) => fly(NODE_POINTS[q.index], q.index)}");
    expect(comp).toMatch(/if \(focusIndex !== undefined\) root\.current\?\.querySelector<HTMLElement>\(`\[data-map-i="\$\{focusIndex\}"\]`\)\?\.focus/);
  });
});

describe("world map: pan, zoom and the mini-map", () => {
  const vp = { w: 1200, h: 700 };
  it("zoom limits: out to where the picture covers the viewport, in to 2.4× that", () => {
    const { min, max } = zoomLimits(vp);
    expect(min).toBeCloseTo(Math.max(1200 / WORLD.W, 700 / WORLD.H));
    expect(max).toBeCloseTo(Math.max(min * 2.4, 1.4));
    expect(clampView({ x: 50, y: 50, s: 0.1 }, vp)).toEqual({ x: 0, y: 0, s: min });
    const far = clampView({ x: -99999, y: -99999, s: 9 }, vp);
    expect(far.s).toBeCloseTo(max);
    expect(far.x).toBeCloseTo(vp.w - WORLD.W * max);
  });

  it("zooming keeps the point under the cursor; Centre on me puts the pin in the middle", () => {
    const v = centreOn({ x: 800, y: 470 }, 1, vp);
    const z = zoomAt(v, 1.25, 600, 350, vp);
    expect((600 - z.x) / z.s).toBeCloseTo((600 - v.x) / v.s);
    expect((350 - z.y) / z.s).toBeCloseTo((350 - v.y) / v.s);
    const c = centreOn(playerPoint(at), 1.5, vp);
    expect(playerPoint(at).x * c.s + c.x).toBeCloseTo(vp.w / 2);
    expect(playerPoint(at).y * c.s + c.y).toBeCloseTo(vp.h / 2);
    // Near the picture's edge it stops at the edge instead (no empty space).
    expect(centreOn(playerPoint(at), zoomLimits(vp).min, vp).x).toBeCloseTo(vp.w - WORLD.W * zoomLimits(vp).min);
  });

  it("the mini-map is a 320 × 200 crop around the player, kept inside the picture", () => {
    expect(MINI).toEqual({ w: 320, h: 200 });
    const crop = miniCrop(NODE_XY.business_orientation);
    const p = crop.at(NODE_XY.business_orientation);
    expect(p.x).toBeCloseTo(160);
    expect(p.y).toBeCloseTo(100);
    const corner = miniCrop({ x: 0, y: 0 });
    expect([corner.left, corner.top]).toEqual([0, 0]);
    // A waypoint outside the crop gets a pointer on the card's edge, pointing its way.
    const pin = miniCrop(playerPoint(at)).at(playerPoint(at));
    const target = miniCrop(playerPoint(at)).at(NODE_XY.business_orientation);
    expect(insideBox(target)).toBe(false);
    const e = edgePoint(pin, target);
    expect(e.x).toBeGreaterThanOrEqual(36);
    expect(e.y).toBeLessThanOrEqual(MINI.h - 60);
    expect(e.angle).toBeGreaterThan(90); // down and to the left
  });

  it("the card shows the pin, the waypoint, a progress ring and the hint", () => {
    expect(comp).toContain("Press <kbd className=\"font-mono\">M</kbd> or click to open map");
    expect(comp).toContain("<ProgressRing pct={data.progress} />");
    expect(comp).toContain('aria-keyshortcuts="M"');
    // Its accessible name starts with its visible words (voice control).
    expect(comp).toContain("aria-label={`Press M or click to open map — ${self ? \"your\" : `${first}'s`} journey map.");
    expect(comp).toContain("{target && <MiniTarget target={target} from={pin} />}");
  });
});

describe("world map: open, close, keyboard, reduced motion", () => {
  it("a full-screen dialog: Esc or × closes it (a popover or the task closes first), Tab stays inside, focus goes back", () => {
    expect(comp).toContain('role="dialog" aria-modal="true" aria-labelledby={titleId}');
    expect(comp).toContain("const inLayer = document.querySelector('.pop-content[data-state=\"open\"]') || taskId;");
    expect(comp).toMatch(/if \(e\.key === "Escape"\) \{\s*if \(inLayer\) return;/);
    expect(comp).toContain("trapFocus(els.indexOf(document.activeElement as HTMLElement), els.length, e.shiftKey)");
    expect(comp).toContain('aria-label="Close the map (Esc or M)"');
    expect(comp).toContain("(opener.current && opener.current !== document.body ? opener.current : card.current)?.focus({ preventScroll: true })");
    expect(trapFocus(5, 6, false)).toBe(0);
    expect(trapFocus(0, 6, true)).toBe(5);
  });

  it("M opens and closes the map, but not while typing or with a modifier", () => {
    expect(isMapKey({ key: "m" })).toBe(true);
    expect(isMapKey({ key: "M" })).toBe(true);
    expect(isMapKey({ key: "m", ctrlKey: true })).toBe(false);
    expect(isMapKey({ key: "m", metaKey: true })).toBe(false);
    expect(isMapKey({ key: "n" })).toBe(false);
    expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: "BUTTON", getAttribute: () => null })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    // Only while the card is on screen (Home) or the map is open.
    expect(comp).toContain("} else if (card.current?.offsetParent) {");
  });

  it("arrow keys walk the road between stops (wrapping), Home / End jump, Enter opens", () => {
    expect(stepNode(0, "ArrowRight")).toBe(1);
    expect(stepNode(26, "ArrowRight")).toBe(0);
    expect(stepNode(0, "ArrowLeft")).toBe(26);
    expect(stepNode(5, "ArrowUp")).toBe(4);
    expect(stepNode(5, "Home")).toBe(0);
    expect(stepNode(5, "End")).toBe(26);
    expect(stepNode(5, "Enter")).toBeNull();
    expect(comp.match(/onKeyDown=\{onNodeKey\(i\)\}|onKey=\{onNodeKey\(i\)\}/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("reduced motion: no fly-to glide, no marching route, no spinning ring, no fade-in", () => {
    expect(comp).toContain("setFlying(!reduced);");
    expect(mapCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.world-map, \.world-route, \.world-objective-ring \{ animation: none; \}/);
  });

  it("the table stays one click away (Map | Table), and Home opens the mini-map", () => {
    expect(comp).toContain("<JourneyTable snap={snap} joiner={joiner} viewer={viewer} onOpenDoc={onOpenDoc} />");
    expect(comp).toContain('onClick={() => show("table")}');
    expect(read("src", "components", "FirstNinetyDays.tsx")).toContain("<JourneyViews snap={snap} joiner={me} viewer={me} onOpenDoc={onOpenDoc} only={only} />");
    expect(read("src", "components", "JoinerDashboard.tsx")).toContain('<FirstNinetyDays snap={snap} me={me} onOpenDoc={openDoc} only="map" />');
  });

  it("no points, scores or leaderboards", () => {
    const code = comp.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/NODE_POINTS|routePoints/g, "");
    expect(code).not.toMatch(/\b(points?|scores?|leaderboards?|XP|rank)\b/i);
  });
});
