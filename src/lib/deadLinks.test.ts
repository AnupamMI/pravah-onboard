// No dead or placeholder links: nothing a person can click points to example.com (or another made-up address).
// Placeholders are in-app notes instead (e.g. "Connect your team chat").
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getCircle } from "@/lib/server/circle";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import { TEAM_CHATS, teamChatNote, teamChatStatus } from "./teamChat";

const ROOT = join(__dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|json|css)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
const sources = files(ROOT).map((p) => ({ p: p.slice(ROOT.length + 1), text: readFileSync(p, "utf8") }));
const PLACEHOLDER = /example\.(com|org|net)|\.example\b|placeholder\.com|your-?company\.com/i;

describe("no dead or placeholder links", () => {
  it("no app source mentions example.com", () => {
    expect(sources.filter((s) => /example\.(com|org|net)/i.test(s.text)).map((s) => s.p)).toEqual([]);
  });

  it("no link (href, mailto:, window.open) is built from a made-up address", () => {
    const bad: string[] = [];
    for (const s of sources) {
      for (const m of s.text.matchAll(/href=\{?\s*[`"'][^`"']*[`"']|mailto:|window\.open\([^)]*\)/g)) {
        if (/mailto:/.test(m[0]) || PLACEHOLDER.test(m[0])) bad.push(`${s.p}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("the seed data has no clickable URLs to made-up sites", async () => {
    const json = JSON.stringify(await loadSnapshot(memoryStore(freshMemory())));
    expect(json.match(/https?:\/\/[^\s"')]+/g)?.filter((u) => PLACEHOLDER.test(u)) ?? []).toEqual([]);
  });

  it("Joiner Circle sends no channel link to the browser", async () => {
    const c = await getCircle({ actorId: "emp_aarav" }, memoryStore(freshMemory()));
    expect(JSON.stringify(c)).not.toMatch(/https?:\/\//);
    expect(c).not.toHaveProperty("channel");
  });
});

describe("Connect your team chat (demo)", () => {
  it("offers Slack, Microsoft Teams and Google Chat, and says plainly that nothing is connected", () => {
    expect(TEAM_CHATS.map((c) => c.name)).toEqual(["Slack", "Microsoft Teams", "Google Chat"]);
    expect(teamChatNote("teams", "2026-Q4")).toBe("Demo — not connected. In a real company this opens the Microsoft Teams channel for the Oct–Dec 2026 joiners.");
    expect(teamChatStatus(null)).toBe("Team chat: Not connected (demo)");
    expect(teamChatStatus("slack")).toBe("Team chat: Slack (demo — not connected)");
  });

  it("the panel has no external link and no brand logo files", () => {
    const ui = readFileSync(join(ROOT, "components", "TeamChat.tsx"), "utf8");
    expect(ui).not.toMatch(/<a\s|href=|window\.open|target="_blank"/);
    expect(ui).not.toMatch(/\.(svg|png|jpe?g|webp)["']/);
    expect(ui).toContain("Where does your company chat?");
  });
});
