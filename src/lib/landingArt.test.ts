import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The landing illustrations are web-sized copies (the originals stay outside the repo).
const DIR = join(process.cwd(), "public", "landing");
const page = readFileSync(join(process.cwd(), "src", "app", "page.tsx"), "utf8");
const copy = readFileSync(join(process.cwd(), "src", "lib", "landingCopy.ts"), "utf8");

describe("landing illustrations", () => {
  it("stay within the size budget and are all used", () => {
    expect(statSync(join(DIR, "office-hero.webp")).size).toBeLessThan(250 * 1024);
    for (const t of ["ai", "checks", "circle", "exit", "journey", "relocation"]) {
      expect(statSync(join(DIR, `tile-${t}.webp`)).size).toBeLessThan(40 * 1024);
      expect(copy).toContain(`/landing/tile-${t}.webp`);
    }
  });

  it("hero is the office cropped from the original (905 × 732), and the page imports it", async () => {
    const sharp = (await import("sharp")).default;
    const m = await sharp(join(DIR, "office-hero.webp")).metadata();
    expect([m.width, m.height]).toEqual([905, 732]);
    // Imported statically: size from the file, and a hashed URL so a re-cropped picture is never served stale.
    expect(page).toContain('import officeHero from "../../public/landing/office-hero.webp"');
    expect(page).toContain("src={officeHero}");
  });

  it("credit the AI, describe the hero and keep the tiles decorative", () => {
    expect(copy).toContain('CREDIT = "Illustrations generated with AI (Google Gemini)"');
    expect(page).toContain("{CREDIT}");
    expect(page).toMatch(/const HERO_ALT =\s*"Illustration of an open-plan office/);
    expect(page).toContain('alt=""');
    // Four keyboard-reachable hotspots, each with its own accessible name.
    expect(copy.match(/aria: "/g)).toHaveLength(4);
  });
});
