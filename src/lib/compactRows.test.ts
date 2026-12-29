import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shortDue } from "@/components/TaskList";
import type { Task } from "@/lib/types";
import { ROLES, ROLES_TITLE } from "./landingCopy";

const task = (over: Partial<Task>) => ({ status: "not_started", due_date: "2026-12-01", completed_at: null, ...over }) as Task;

describe("compact task rows (My responsibilities, Pending & overdue)", () => {
  it("say lateness and dates in short plain words", () => {
    expect(shortDue(task({ due_date: "2026-11-23" }), "2026-12-23")).toBe("30 days late");
    expect(shortDue(task({ due_date: "2026-12-22" }), "2026-12-23")).toBe("1 day late");
    expect(shortDue(task({ status: "completed", completed_at: "2026-10-16T09:00:00Z" }), "2026-12-23")).toBe("Done 16 Oct");
    expect(shortDue(task({ due_date: "2026-12-27" }), "2026-12-23")).toBe("Due 27 Dec");
  });

  it("use an icon + short text, not all-caps chips or a full-size button per row", () => {
    const mgr = readFileSync("src/components/ManagerDashboard.tsx", "utf8");
    const resp = mgr.slice(mgr.indexOf("function Responsibilities("), mgr.indexOf("function RespIcon("));
    expect(resp).not.toMatch(/StatusChip|className="chip|btn btn-sm/);
    expect(resp).toContain("all ${counted.length} done ✓");
    expect(resp).toContain("useState(!allDone)"); // collapsed when all done, open when something needs action
    const list = readFileSync("src/components/TaskList.tsx", "utf8");
    expect(list).toContain("<TaskList tasks={sorted} snap={snap} me={me} limit={3} compact />");
    expect(list).toContain('className="line-clamp-2 font-medium break-words"'); // 2 lines, not "…" mid-word
  });

  it("landing role cards: a heading, three equal cards, no leading ellipsis", () => {
    expect(ROLES_TITLE).toBe("See it as");
    expect(ROLES.map((r) => `${r.label} — ${r.who}`)).toEqual(["New joiner — Sneha · Day 31", "Manager — Ananya · HR Manager", "HR — Meera · People Partner"]);
    for (const r of ROLES) expect(r.label).not.toMatch(/^…|^\.\.\./);
  });
});
