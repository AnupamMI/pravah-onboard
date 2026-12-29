// HR's anonymous-question rows: a plain meta line ("Asked 18 Dec · not in any document · Engineering") — no tool names.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { askedLine, plainReason } from "@/components/AnonQuestions";

describe("anonymous questions: compact rows in plain words", () => {
  it("says why a question came to HR without jargon", () => {
    expect(plainReason("not covered by any document")).toBe("not in any document");
    expect(plainReason("ambiguous — the documents don't settle it")).toBe("the documents don't settle it");
    expect(plainReason("depends on personal situation")).toBe("depends on the person's situation");
    expect(plainReason(null)).toBe("not in any document");
  });

  it("meta line: date, reason (only while it needs a reply), department", () => {
    expect(askedLine({ created_at: "2026-12-18T09:00:00Z", triage_reason: "not covered by any document", department: "Engineering", status: "pending" })).toBe("Asked 18 Dec · not in any document · Engineering");
    expect(askedLine({ created_at: "2026-12-18T09:00:00Z", triage_reason: null, department: null, status: "answered" })).toBe("Asked 18 Dec · department hidden");
  });

  it("the HR rows don't show 'Helpdesk · rules' or 'Helpdesk · AI' any more", () => {
    const ui = readFileSync("src/components/AnonQuestions.tsx", "utf8");
    expect(ui).not.toMatch(/Helpdesk · rules|Helpdesk · AI|· \{q\.triage_source === "llm" \? "AI" : "rules"\}/);
  });
});
