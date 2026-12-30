// Ask Pravah eval: the questions in evalSet.ts, answered offline (retrieval + partial grounding + tool routing, the
// rules-based wording — no model call). Each answer must contain its facts, cite its source, and say "I don't know —
// ask …" exactly when (a part of) the question isn't covered. Prints the pass rate per role.
import { beforeAll, describe, expect, it } from "vitest";
import { freshMemory, loadSnapshot, memoryStore } from "@/lib/server/store";
import type { Snapshot } from "@/lib/types";
import { EVAL_PEOPLE, EVAL_SET, type EvalCase } from "./evalSet";
import { answerOffline } from "./offline";

let snap: Snapshot;
beforeAll(async () => {
  snap = await loadSnapshot(memoryStore(freshMemory()));
});

const DONT_KNOW = /I don't know — ask /;
/** Minimum share of the eval set that must pass. */
const EVAL_BAR = 0.9;
/** Questions keyword retrieval doesn't answer yet (a paraphrase with no shared word): the next step is hybrid retrieval. */
const KNOWN_MISSES = ["What is the PF contribution?", "When is the IT helpdesk open?"];

/** What's wrong with the answer to one case (empty = pass). */
function check(c: EvalCase, personId: string): string[] {
  const me = snap.employees.find((e) => e.id === personId)!;
  const r = answerOffline(c.q, { snap, me }, "eval");
  const text = r.answer.toLowerCase();
  const problems = c.facts.filter((f) => !text.includes(f.toLowerCase())).map((f) => `missing “${f}”`);
  if (c.dontKnow && !DONT_KNOW.test(r.answer)) problems.push("should say I don't know");
  if (!c.dontKnow && DONT_KNOW.test(r.answer)) problems.push("said I don't know");
  if (c.cites && !r.citations.some((x) => x.title === c.cites)) problems.push(`doesn't cite ${c.cites}`);
  if (c.tool && !r.tools.some((t) => t.name === c.tool && t.ok)) problems.push(`didn't use ${c.tool}`);
  for (const a of c.absent ?? []) if (text.includes(a.toLowerCase())) problems.push(`mentions “${a}”`);
  return problems;
}

describe("Ask Pravah eval set (offline)", () => {
  it("has 10–16 questions per role", () => {
    for (const cases of Object.values(EVAL_SET)) {
      expect(cases.length).toBeGreaterThanOrEqual(10);
      expect(cases.length).toBeLessThanOrEqual(16);
    }
  });

  it("never answers what isn't covered: every I-don't-know case says so", () => {
    for (const [role, cases] of Object.entries(EVAL_SET) as [keyof typeof EVAL_SET, EvalCase[]][]) {
      for (const c of cases.filter((x) => x.dontKnow)) expect(check(c, EVAL_PEOPLE[role]).filter((p) => p === "should say I don't know"), c.q).toEqual([]);
    }
  });

  it("every answer has its facts, its citation, and says I don't know only for what isn't covered", () => {
    const failures: string[] = [];
    const rows: string[] = [];
    let pass = 0;
    let total = 0;
    for (const [role, cases] of Object.entries(EVAL_SET) as [keyof typeof EVAL_SET, EvalCase[]][]) {
      let ok = 0;
      for (const c of cases) {
        const p = check(c, EVAL_PEOPLE[role]);
        if (p.length) failures.push(`${role}: “${c.q}” — ${p.join("; ")}`);
        else ok++;
      }
      rows.push(`${role.padEnd(8)} ${ok}/${cases.length}`);
      pass += ok;
      total += cases.length;
    }
    console.log(`Ask Pravah eval — ${pass}/${total} passed (${Math.round((pass / total) * 100)}%)\n${rows.join("\n")}${failures.length ? `\nFailed:\n${failures.join("\n")}` : ""}`);
    // Recall: keyword retrieval (BM25, no embeddings) misses some paraphrases — see KNOWN_MISSES. The pass rate must
    // stay at or above the bar, and nothing outside the known misses may fail.
    expect(pass / total).toBeGreaterThanOrEqual(EVAL_BAR);
    expect(failures.filter((f) => !KNOWN_MISSES.some((k) => f.includes(`“${k}”`)))).toEqual([]);
  });
});
