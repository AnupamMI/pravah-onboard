import { describe, expect, it } from "vitest";
import { pickActive, readingLine, scrollProgress, shortLabel } from "@/lib/scrollspy";

// Three stacked sections and a side-by-side pair, as rects relative to the viewport.
const at = (offset: number) => [
  { id: "a", top: 100 - offset, bottom: 500 - offset },
  { id: "b", top: 532 - offset, bottom: 900 - offset },
  { id: "b2", top: 532 - offset, bottom: 700 - offset }, // right-hand column next to b
  { id: "c", top: 932 - offset, bottom: 1400 - offset },
  { id: "d", top: 1432 - offset, bottom: 1600 - offset },
];

describe("scroll-spy", () => {
  const line = readingLine(64, 900); // 64 + 22% of 836
  it("puts the reading line a little below the header", () => {
    expect(line).toBe(64 + 184);
    expect(readingLine(64, 300)).toBe(64 + 64); // never closer than 64px
  });
  it("top of the page → the first section, even before it reaches the line", () => {
    expect(pickActive(at(0), line, true, false)).toBe("a");
  });
  it("middle → the section spanning the reading line; the left column wins a side-by-side tie", () => {
    expect(pickActive(at(400), line, false, false)).toBe("b");
    expect(pickActive(at(800), line, false, false)).toBe("c");
  });
  it("in the gap between two sections → the one above, not the next one", () => {
    // line at 248: with offset 670, b ends at 230 and c starts at 262
    expect(pickActive(at(670), line, false, false)).toBe("b");
  });
  it("bottom of the page → the last section, though it never reaches the line", () => {
    expect(pickActive(at(1000), line, false, true)).toBe("d");
  });
  it("progress through the page", () => {
    expect(scrollProgress(0, 3000, 900)).toBe(0);
    expect(scrollProgress(1050, 3000, 900)).toBe(0.5);
    expect(scrollProgress(5000, 3000, 900)).toBe(1);
    expect(scrollProgress(0, 800, 900)).toBe(1);
  });
  it("short single-line labels for long section names", () => {
    expect(shortLabel("Ask HR anything, anonymously")).toBe("Ask HR anonymously");
    expect(shortLabel("Documents & learning")).toBe("Documents");
    expect(shortLabel("This week")).toBe("This week");
  });
});
