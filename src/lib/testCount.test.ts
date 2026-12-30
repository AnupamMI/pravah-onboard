// The test count shown on the landing page, in the README and in the docs is one number: update all of them together.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("test count", () => {
  it("the landing page, README, docs/TESTING.md and docs/ARCHITECTURE.md all show the same number", () => {
    const n = readFileSync("src/app/page.tsx", "utf8").match(/const TEST_COUNT = (\d+);/)?.[1];
    expect(n).toBeTruthy();
    expect(readFileSync("README.md", "utf8")).toContain(`# ${n} tests ·`);
    expect(readFileSync("docs/TESTING.md", "utf8")).toContain(`# ${n} Vitest tests`);
    const arch = readFileSync("docs/ARCHITECTURE.md", "utf8");
    expect(arch).toContain(`| **Tests** | ${n} Vitest tests`);
    expect(arch).toContain(`| Tests (40+) | ✅ ${n} |`);
  });
});
