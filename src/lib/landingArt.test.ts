import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The landing illustrations are web-sized copies (the originals stay outside the repo).
const DIR = join(process.cwd(), "public", "landing");
const page = readFileSync(join(process.cwd(), "src", "app", "page.tsx"), "utf8");

describe("landing illustrations", () => {
  it("stay within the size budget and are all used", () => {
    expect(statSync(join(DIR, "office-hero.webp")).size).toBeLessThan(250 * 1024);
    for (const t of ["ai", "checks", "circle", "exit", "journey", "relocation"]) {
      expect(statSync(join(DIR, `tile-${t}.webp`)).size).toBeLessThan(40 * 1024);
      expect(page).toContain(`/landing/tile-${t}.webp`);
    }
  });

  it("credit the AI, describe the hero and keep the tiles decorative", () => {
    expect(page).toContain("Illustrations generated with AI (Google Gemini)");
    expect(page).toMatch(/const HERO_ALT =\s*"Illustration of an open-plan office/);
    expect(page).toContain('alt=""');
    // Four keyboard-reachable hotspots, each with its own accessible name.
    expect(page.match(/aria: "/g)).toHaveLength(4);
  });
});
