import { describe, expect, it } from "vitest";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { llmReport, numbersFrom, rulesReport } from "@/lib/agents/insight";
import type { Health } from "@/lib/health";
import { healthOverview, listText } from "@/lib/overview";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";
import { joinersOf } from "@/lib/views";

const person = (name: string) => ({ id: name.toLowerCase(), name: `${name} Test` }) as Employee;
const health = (score: number, band: Health["band"], signals: Health["signals"] = []): Health => ({ score, band, signals, flags: [] });

describe("HR overview sentence", () => {
  it("seed data: counts and names agree (3 of 5 on track; the rest by band; on-track flags named as such)", async () => {
    const snap = await loadSnapshot(memoryStore(freshMemory()));
    const o = healthOverview(joinersOf(snap));
    expect(o.text).toBe("3 of 5 joiners are on track. Sneha needs support and Priya is on watch; Aarav is on track but has a pending manager note.");
    // Same structured data: on track = total − watch − support, and every flagged name is one of the on-track ones.
    expect(o.onTrack).toBe(o.total - o.watch.length - o.support.length);
    expect(o.flagged.map((f) => f.name)).toEqual(["Aarav"]);
  });

  it("list grammar: “A”, “A and B”, “A, B and C”", () => {
    expect(listText(["A"])).toBe("A");
    expect(listText(["A", "B"])).toBe("A and B");
    expect(listText(["A", "B", "C"])).toBe("A, B and C");
    expect(listText([])).toBe("");
  });

  it("plurals and edge cases", () => {
    const signal = { key: "mandatory_overdue", label: "Mandatory / compliance overdue", detail: "1 task", points: -12 };
    expect(healthOverview([{ joiner: person("Ann"), health: health(90, "on_track") }]).text).toBe("The 1 joiner is on track.");
    expect(
      healthOverview([
        { joiner: person("Ann"), health: health(30, "needs_support") },
        { joiner: person("Bo"), health: health(40, "needs_support") },
        { joiner: person("Cy"), health: health(60, "watch") },
        { joiner: person("Di"), health: health(65, "watch") },
        { joiner: person("Ed"), health: health(70, "watch") },
        { joiner: person("Fay"), health: health(80, "on_track", [signal]) },
      ]).text,
    ).toBe("1 of 6 joiners is on track. Ann and Bo need support and Cy, Di and Ed are on watch; Fay is on track but has overdue compliance training.");
    expect(healthOverview([]).text).toBe("No joiners yet.");
  });
});

describe("Insight agent's LLM summary: no invented numbers or bands", () => {
  const fake = (summary: string): LlmProvider => ({ name: "fake", model: "f", available: true, chat: async () => ({ content: JSON.stringify({ summary, interventions: ["Run a short setup clinic in week one for every joiner."] }), tool_calls: [] }) });

  it("rejects a count it was never given, or a health band; accepts numbers from the themes", async () => {
    const snap = await loadSnapshot(memoryStore(freshMemory()));
    const base = rulesReport(snap, snap.employees.filter((e) => e.role === "joiner"));
    expect(base.themes.length).toBeGreaterThan(0);
    await expect(llmReport(base, fake("3 of 5 joiners are on track, but setup problems keep coming up in feedback."))).rejects.toThrow(/number that isn't in the data/);
    await expect(llmReport(base, fake("Most joiners are on track, but setup problems keep coming up in feedback."))).rejects.toThrow(/health bands/);
    const n = base.themes[0].mentions;
    const ok = await llmReport(base, fake(`“${base.themes[0].title}” came up ${n} time${n === 1 ? "" : "s"} in feedback; HR should look at it first.`));
    expect(ok.source).toBe("llm");
    expect(numbersFrom("a 2 and 22", "x 22 y 2")).toBe(true);
    expect(numbersFrom("7 people", "x 22 y 2")).toBe(false);
  });
});
