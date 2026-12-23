import { describe, expect, it } from "vitest";
import { buildSeed } from "@/data/seed";
import { citedTitles, searchDocs, tokenize } from "./search";

const docs = buildSeed().documents;
const search = (q: string) => searchDocs(docs, q, "Meera Joshi (People Partner)");

describe("grounded document search (BM25)", () => {
  it("finds the POSH deadline in the POSH overview", () => {
    const r = search("When is POSH training due?");
    expect(r.grounded).toBe(true);
    expect(citedTitles(r).map((c) => c.title)).toContain("POSH overview");
    expect(r.hits.some((h) => h.title === "POSH overview" && h.text.includes("Day 7"))).toBe(true);
  });

  it("answers leave entitlement from the leave policy", () => {
    const r = search("How many days of earned leave do I get?");
    expect(r.hits[0].title).toBe("Leave policy summary");
    expect(r.hits[0].text).toContain("18 days");
  });

  it("finds who handles payroll in the support directory", () => {
    const r = search("Who do I contact for payroll?");
    expect(r.hits[0].title).toBe("Employee support directory");
    expect(r.hits[0].text).toContain("payroll@acevector.example");
  });

  it.each(["What is the maternity leave policy?", "Can I bring my dog to the office?", "What's the gym reimbursement?", "What is the policy for remote work?"])(
    "is not grounded for %s, and names who to ask",
    (q) => {
      const r = search(q);
      expect(r.grounded).toBe(false);
      expect(r.hits).toEqual([]);
      expect(r.askOwner).toMatch(/Meera Joshi|People Partner/);
    },
  );

  it("tolerates model rephrasing with filler words", () => {
    expect(search("POSH training completion timeline").grounded).toBe(true);
    expect(search("laptop pickup Day 1").grounded).toBe(true);
  });

  it("stems word forms to the same token", () => {
    expect(tokenize("declare")).toEqual(tokenize("declared"));
    expect(tokenize("trainings")).toEqual(tokenize("training"));
  });
});
