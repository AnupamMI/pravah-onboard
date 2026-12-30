// Ask Pravah answer quality: multi-part questions are grounded part by part (documents + HR-approved FAQ), each
// uncovered part says "I don't know — ask {owner}", and an empty / invalid model reply is retried once on the next
// model (logged in the AI audit) before the rules answer.
import { beforeEach, describe, expect, it } from "vitest";
import type { AiCallRow } from "@/lib/aiAudit";
import type { ChatMessage, ChatResult, LlmProvider } from "@/lib/assistant/llm-types";
import { answerOffline } from "@/lib/assistant/offline";
import { runAssistant } from "@/lib/assistant/run";
import { runTool } from "@/lib/assistant/tools";
import { FAQ_TITLE, groundQuestion, splitQuestion, withUncoveredParts } from "@/lib/docs/grounding";
import { DEFAULT_MODELS, type ModelSpec } from "@/lib/modelChain";
import { flushAiAudit } from "@/lib/server/audit";
import { chainLlm, clearPacingForTests, invalidReply, setSleepForTests } from "@/lib/server/llm";
import { freshMemory, loadSnapshot, memoryStore, type Store } from "@/lib/server/store";
import type { Snapshot } from "@/lib/types";

const Q = "Can I work from home in my first month, and how many sick days do I get?";
const MEERA = "Meera Joshi (People Partner)";

let mem: ReturnType<typeof freshMemory>;
let store: Store;
let snap: Snapshot;
beforeEach(async () => {
  mem = freshMemory();
  store = memoryStore(mem);
  snap = await loadSnapshot(store);
  clearPacingForTests();
  setSleepForTests(async () => undefined);
});
const sneha = () => ({ snap, me: snap.employees.find((e) => e.id === "emp_sneha")! });

describe("multi-part questions", () => {
  it("splits at a new question, not at every 'and'", () => {
    expect(splitQuestion(Q)).toEqual(["Can I work from home in my first month", "how many sick days do I get"]);
    expect(splitQuestion("Who handles seat and ID card requests?")).toEqual(["Who handles seat and ID card requests"]);
    expect(splitQuestion("When is POSH due? Where is the IT desk?")).toEqual(["When is POSH due", "Where is the IT desk"]);
    expect(splitQuestion("How many days of earned leave do I get?")).toHaveLength(1);
  });

  it("the review's question: sick days from the leave policy, work from home from the HR-approved FAQ", () => {
    const g = groundQuestion(snap.documents, snap.faq, Q, MEERA);
    expect(g.parts.map((p) => p.grounded)).toEqual([true, true]);
    expect(g.parts[0].passages.some((p) => p.document === FAQ_TITLE && /three days a week/.test(p.text))).toBe(true);
    expect(g.parts[1].passages[0]).toMatchObject({ document: "Leave policy summary" });
    expect(g.parts[1].passages[0].text).toMatch(/12 days a year, available from Day 1/);

    const r = answerOffline(Q, sneha(), "test");
    expect(r.answer).toMatch(/12 days a year, available from Day 1/);
    expect(r.answer).toMatch(/three days a week/);
    expect(r.answer).not.toMatch(/I don't know/);
    expect(r.citations.map((c) => c.title)).toEqual(expect.arrayContaining(["Leave policy summary", FAQ_TITLE]));
  });

  it("without the FAQ answer, only the uncovered part says I don't know — ask Meera", () => {
    const noFaq = { ...snap, faq: [] };
    const r = answerOffline(Q, { snap: noFaq, me: sneha().me }, "test");
    expect(r.answer).toMatch(/12 days a year, available from Day 1/);
    expect(r.answer).toContain("Can I work from home in my first month?** I don't know — ask Meera Joshi (People Partner).");
    expect(r.citations.map((c) => c.title)).toEqual(["Leave policy summary"]);
  });

  it("nothing covered → exactly one I don't know (no part list)", () => {
    const res = runTool("search_docs", { query: "What is the dress code?" }, sneha()) as { grounded: boolean; if_not_grounded_say: string; parts?: unknown };
    expect(res.grounded).toBe(false);
    expect(res.if_not_grounded_say).toBe(`I don't know — ask ${MEERA}.`);
    expect(res.parts).toBeUndefined();
  });

  it("the FAQ is cited as HR-approved FAQ, and a joiner never gets another department's FAQ answer", () => {
    const faq = [{ id: "x", question: "Is there a gym pass?", reply: "Yes — the Technology gym pass is ₹1,000 a month.", department: "Technology", replied_at: "2026-12-01" }];
    const tech = { ...snap, faq };
    const hr = runTool("search_docs", { query: "Is there a gym pass?" }, { snap: tech, me: sneha().me }) as { grounded: boolean };
    expect(hr.grounded).toBe(false); // Sneha is in HR
    const aarav = runTool("search_docs", { query: "Is there a gym pass?" }, { snap: tech, me: snap.employees.find((e) => e.id === "emp_aarav")! }) as { grounded: boolean; passages: { document: string }[] };
    expect(aarav.grounded).toBe(true);
    expect(aarav.passages[0].document).toBe(FAQ_TITLE);
  });

  it("an LLM answer that skips an uncovered part gets that part's I don't know added", async () => {
    const noFaq = { ...snap, faq: [] };
    const ctx = { snap: noFaq, me: sneha().me };
    const calls: ChatMessage[][] = [];
    const llm: LlmProvider = {
      name: "fake",
      model: "fake",
      available: true,
      chat: async (m) => {
        calls.push(m);
        return calls.length === 1
          ? { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "search_docs", arguments: JSON.stringify({ query: Q }) } }] }
          : { content: "You get **12 days a year** of casual / sick leave from Day 1 (Source: Leave policy summary).", tool_calls: [] };
      },
    };
    const r = await runAssistant(Q, [], ctx, llm);
    expect(r.mode).toBe("ai");
    expect(r.answer).toMatch(/12 days a year/);
    expect(r.answer).toContain("I don't know — ask Meera Joshi (People Partner).");
    expect(withUncoveredParts(r.answer, { parts: [] })).toBe(r.answer);
  });
});

describe("empty or invalid model replies", () => {
  const BIG = DEFAULT_MODELS.main;
  const SMALL = DEFAULT_MODELS.small;
  const spec = (model: string): ModelSpec => ({ provider: "groq", model, label: model.replace(/^.*\//, "") });
  const reply = (content: string | null): ChatResult => ({ content, tool_calls: [], usage: { in: 10, out: 5 } });
  function fakes(script: Record<string, ChatResult>) {
    const asked: string[] = [];
    const make = (s: ModelSpec): LlmProvider => ({ name: "groq", model: s.model, available: true, chat: async () => (asked.push(s.model), script[s.model]) });
    return { make, asked };
  }
  const rows = () => mem.ai_calls as unknown as AiCallRow[];

  it("recognises empty and raw tool-call replies", () => {
    expect(invalidReply(reply(""))).toBe("empty answer");
    expect(invalidReply(reply("  "))).toBe("empty answer");
    expect(invalidReply(reply('<function=search_docs>{"query":"leave"}</function>'))).toMatch(/invalid answer/);
    expect(invalidReply(reply("You get 12 days."))).toBeNull();
    expect(invalidReply({ content: null, tool_calls: [{ id: "1", type: "function", function: { name: "x", arguments: "{}" } }] })).toBeNull();
  });

  it("retries once on the next model, and the AI audit says why", async () => {
    const f = fakes({ [BIG]: reply(""), [SMALL]: reply("You get 12 days.") });
    const llm = chainLlm("assistant", { store, now: () => Date.parse("2026-12-29T10:00:00Z"), make: f.make, specs: [spec(BIG), spec(SMALL)], setupModel: "none" });
    const res = await llm.chat([{ role: "user", content: "sick days?" }], [], { requireAnswer: true });
    expect(res.content).toBe("You get 12 days.");
    expect(f.asked).toEqual([BIG, SMALL]);
    await flushAiAudit();
    const first = rows().find((r) => r.model === BIG)!;
    expect(first.outcome).toBe("validated_reject");
    expect(first.reject_reason).toMatch(/empty answer — retrying on the next model/);
    expect(rows().find((r) => r.model === SMALL)!.outcome).toBe("ok");
  });

  it("only once: a second empty reply goes to the rules answer", async () => {
    const f = fakes({ [BIG]: reply(""), [SMALL]: reply(""), [DEFAULT_MODELS.gemini]: reply("never asked") });
    const llm = chainLlm("assistant", { store, now: () => Date.parse("2026-12-29T10:00:00Z"), make: f.make, specs: [spec(BIG), spec(SMALL), spec(DEFAULT_MODELS.gemini)], setupModel: "none" });
    await expect(llm.chat([{ role: "user", content: "x" }], [], { requireAnswer: true })).rejects.toThrow(/also after a retry/);
    expect(f.asked).toEqual([BIG, SMALL]);
    const r = await runAssistant("How many sick days do I get?", [], sneha(), llm);
    expect(r.mode).toBe("offline");
    expect(r.answer).toMatch(/12 days a year/);
  });

  it("without requireAnswer (agent drafts) an empty reply is returned as before", async () => {
    const f = fakes({ [BIG]: reply(""), [SMALL]: reply("x") });
    const llm = chainLlm("assistant", { store, now: () => Date.parse("2026-12-29T10:00:00Z"), make: f.make, specs: [spec(BIG), spec(SMALL)], setupModel: "none" });
    expect((await llm.chat([{ role: "user", content: "x" }], [])).content).toBe("");
    expect(f.asked).toEqual([BIG]);
  });
});
