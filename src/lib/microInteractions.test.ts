import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Micro-interactions (src/components/Motion.tsx): where they are used, and that reduced motion turns them off.
const read = (p: string) => readFileSync(p, "utf8");
const motion = read("src/components/Motion.tsx");
const css = read("src/app/globals.css");
const files = {
  agents: read("src/components/Agents.tsx"),
  core: read("src/components/AiCoreCard.tsx"),
  room: read("src/components/controlRoom/ControlRoom.tsx"),
  anon: read("src/components/AnonQuestions.tsx"),
  exit: read("src/components/ExitFlow.tsx"),
  letters: read("src/components/Letters.tsx"),
  hr: read("src/components/HrDashboard.tsx"),
  ui: read("src/components/ui.tsx"),
  shell: read("src/components/AppShell.tsx"),
};

describe("micro-interactions", () => {
  it("busy buttons show their state inside the button, and tell screen readers", () => {
    for (const f of [files.agents, files.core, files.room]) expect(f).toMatch(/<ProgressButton[^>]*busy=\{(working|running)\}[\s\S]{0,300}Run agents now/);
    expect(files.room).toMatch(/<ProgressButton[\s\S]{0,300}Send test trace/);
    expect(files.anon).toMatch(/<ProgressButton[\s\S]{0,400}Approve &amp; publish/);
    expect(motion).toContain('working: "Working…", done: "Done ✓", error: "Couldn\'t — try again"');
    expect(motion).toContain("DONE_MS = 1500");
    expect(motion).toMatch(/role="status" aria-live="polite"/);
  });

  it("hold to confirm is used ONLY for marking someone as leaving and issuing a letter, with a keyboard two-step", () => {
    const holders = Object.entries(files).filter(([, src]) => src.includes("<HoldButton")).map(([k]) => k);
    expect(holders.sort()).toEqual(["exit", "letters"]);
    expect(files.letters).toMatch(/<HoldButton[\s\S]{0,300}Approve &amp; issue/);
    expect(files.exit).toMatch(/<HoldButton[\s\S]{0,300}Mark leaving \/ not joining/);
    // Enter in a form field must not get around the hold.
    expect(files.exit).toContain("onSubmit={(e) => e.preventDefault()}");
    expect(motion).toContain("HOLD_MS = 1000");
    expect(motion).toContain('confirmLabel = "Confirm?"');
    expect(motion).toContain("e.detail > 0"); // a click without a pointer press (keyboard, screen reader) → two steps
  });

  it("tabs and toggles glide; menus grow from their trigger", () => {
    expect(files.hr.match(/<GlidePill/g)).toHaveLength(1); // Brief data / Demo scale (HR's groups are a sidebar accordion now)
    expect(files.agents).toContain("<GlidePill"); // approval-queue filters
    expect(files.ui).toContain("<GlidePill"); // segmented tabs
    expect(css).toContain("transform-origin: var(--radix-popover-content-transform-origin)");
    expect(css).toContain("transform-origin: var(--radix-tooltip-content-transform-origin)");
    expect(files.ui).toMatch(/transformOrigin = `\$\{origin\.x - el\.offsetLeft\}px/); // modals (cohort channel panel)
    expect(files.shell).toContain("<Popover.Root"); // the person switcher is a menu now, not a native select
  });

  it("the gliding pill is drawn at once (plain CSS), not only after Motion's lazily loaded features arrive", () => {
    const pill = motion.slice(motion.indexOf("export function GlidePill"), motion.indexOf("// ------------------------------------------------------------------ ProgressButton"));
    expect(pill).not.toContain("<m.span"); // placed before the features loaded, it stayed 0×0 (e.g. "Brief data" invisible)
    expect(pill).toContain("transform: `translate(${box.x}px, ${box.y}px)`");
    expect(pill).toContain("motion-reduce:!transition-none");
    // "Brief data" / "Demo scale": the selected text is the opposite of the ink pill in light AND dark.
    expect(files.hr).toContain("${scale === on ? `text-surface ${PILL_OWN}`");
  });

  it("calendar buttons' accessible names start with their visible text (WCAG 2.5.3)", () => {
    const meetings = readFileSync("src/components/Meetings.tsx", "utf8");
    expect(meetings).toContain("aria-label={`Add to calendar: “${m.title}” on ${dayLabel(m.date)} (.ics file)`}");
  });

  it("reduced motion: instant changes everywhere, and no gimmicks", () => {
    expect(motion).toContain('reducedMotion="user"');
    expect(motion).toContain("useReducedMotion()");
    const reduced = css.split("@media (prefers-reduced-motion: reduce)").slice(1).join("\n");
    for (const sel of [".pop-content", ".tip-content", ".countdown-bar", ".spin"]) expect(reduced).toContain(sel);
    for (const src of [motion, ...Object.values(files)]) expect(src).not.toMatch(/magnetic|\btilt|heartbeat|heart-burst|like-heart/i);
  });
});
