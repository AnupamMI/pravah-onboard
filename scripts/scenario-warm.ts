// Fills the scenario bank (src/lib/scenarios.ts) in the CURRENT data source (live Supabase when the env is set): for
// every module with a knowledge check, 5 sets × 4 scenarios, written by the AI one set at a time, validated, retried
// up to 2 times, stored as DRAFT. Idempotent: only gaps are filled. Every call goes through the tracked provider, so it
// appears in the AI audit (feature "scenario_gen") and the AI Control Room. Never prints keys.
//
// Demo setup: drafts nobody has reviewed are then marked approved by HR (Meera) — recorded as a SEED approval.
//   npm run scenario:warm                      fill gaps + seed-approve new drafts
//   npm run scenario:warm -- --no-seed-approve  leave new scenarios as drafts for HR to review on /hr/ai
//   npm run scenario:warm -- --export           also write the bank to src/data/scenarioBank.json (in-memory store)
//   npm run scenario:warm -- --skip-generate    no AI calls: only the seed approval / export
//   npm run scenario:warm -- --sets 5           how many sets per module to fill (default 2: enough to rotate)
//   npm run scenario:warm -- --force-review     re-run the AI reviewer over every scenario (default: unreviewed only)
//   npm run scenario:warm -- --wait             wait out the provider's limit (up to 20 min each time) instead of stopping
//   npm run scenario:warm -- --no-review        skip the reviewer pass (new drafts then stay drafts: only passed ones are seed-approved)
// Reviewer pass: a second call per scenario checks it is logical, has exactly one clearly correct option that follows
// the document, shares no PII with outsiders, and has no other defensible option. Failed → draft with the reason.
// Model: the setup model (SETUP_MODEL, default qwen/qwen3.8-27b) — never a live model, so the live quotas are left
// alone. Stops on its own at SETUP_DEADLINE (default 31 Dec 2026 12:00 IST).
import { readFileSync, writeFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  (await import("./setup-guard")).stopAtDeadline("scenario:warm");
  const args = new Set(process.argv.slice(2));
  const { getStore } = await import("../src/lib/server/store");
  const { flushAiAudit } = await import("../src/lib/server/audit");
  const { warmScenarioBank, seedApproveDrafts, quizModules, scenarioLlm, reviewScenarioBank } = await import("../src/lib/server/scenarios");
  const { moduleCounts } = await import("../src/lib/scenarios");
  const store = getStore();
  // Tracked like every live feature: counted in today's AI budget and written to the AI audit as "scenario_gen",
  // with the model that wrote it (the smaller scenario model, not the live one).
  const llm = scenarioLlm();
  const argv = process.argv.slice(2);
  const sets = Math.max(1, Math.min(5, Number(argv[argv.indexOf("--sets") + 1]) || 2));
  console.log(`target: ${sets} complete set(s) per module`);
  console.log(`source: ${store.mode} · LLM: ${llm.available ? `${llm.name} (${llm.model})` : `offline — ${llm.reason}`}`);
  if (store.mode === "memory") console.log("Note: in-memory store — the bank lives only in this process. Set the Supabase env to warm the live database.");

  const review = !args.has("--no-review") && !args.has("--skip-generate");
  const failed: { id: string; reason: string }[] = [];
  let reviewCalls = 0;
  let pendingReviews = 0;
  const runReview = async (force: boolean) => {
    const r = await reviewScenarioBank(store, llm, { force, maxWaitMs: args.has("--wait") ? 20 * 60_000 : 0, log: (l) => console.log(`  ${l}`) });
    failed.push(...r.failed);
    reviewCalls += r.calls;
    pendingReviews = r.pending;
    console.log(`Review: ${r.reviewed} reviewed · ${r.passed} passed · ${r.failed.length} failed${r.pending ? ` · ${r.pending} not reviewed yet (re-run)` : ""}`);
    return r;
  };
  if (review) await runReview(args.has("--force-review"));
  // Generate replacements for failed / missing slots, review them, repeat (bounded) until every target set is full.
  let results: Awaited<ReturnType<typeof warmScenarioBank>> = [];
  for (let round = 1; round <= 3 && !args.has("--skip-generate"); round++) {
    results = await warmScenarioBank(store, llm, { maxSets: sets, log: (l) => console.log(`  ${l}`) });
    const added = results.reduce((s, r) => s + r.added, 0);
    if (review && added) await runReview(false);
    if (!added) break; // nothing missing (or the provider's limit hit): done
  }
  console.log("\nScenario bank:");
  for (const r of results) console.log(`  ${r.missing ? "✗" : "✓"} ${r.title.padEnd(32)} +${r.added} new · ${r.calls} AI call(s)${r.missing ? ` · ${r.missing} still missing (re-run to fill)` : ""}`);
  if (review) {
    console.log(`\nReviewer: ${failed.length} failed this run · ${reviewCalls} review call(s)`);
    for (const f of failed) console.log(`  ✗ ${f.id}: ${f.reason}`);
  }

  if (!args.has("--no-seed-approve")) {
    const n = await seedApproveDrafts(store);
    console.log(`\nSeed approval: ${n} new draft(s) marked approved by HR (Meera) at demo setup — recorded as review_source "seed".`);
  }
  const bank = await store.all<import("../src/lib/scenarios").ScenarioRow>("scenario_bank");
  const mods = await quizModules(store);
  const { usableSets, showable } = await import("../src/lib/scenarios");
  for (const c of moduleCounts(bank, mods.map((m) => m.id))) {
    const complete = usableSets(bank, [c.doc_id]).filter((k) => bank.filter((s) => s.doc_id === k.doc_id && s.set_no === k.set_no && showable(s)).length >= 4).length;
    console.log(`  ${c.doc_id.padEnd(20)} ${c.approved} approved · ${c.draft} draft · ${c.rejected} rejected · ${complete} complete approved set(s)`);
  }

  if (args.has("--export")) {
    const rows = bank
      .filter((s) => s.status !== "rejected")
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
      .map(({ id, doc_id, set_no, situation, question, options, answer, model, created_at, edited, ai_review, ai_review_reason, ai_review_model }) => ({ id, doc_id, set_no, situation, question, options, answer, model, created_at, edited, ai_review: ai_review ?? null, ai_review_reason: ai_review_reason ?? null, ai_review_model: ai_review_model ?? null }));
    writeFileSync("src/data/scenarioBank.json", JSON.stringify(rows, null, 1) + "\n");
    console.log(`\nExported ${rows.length} scenarios to src/data/scenarioBank.json`);
  }
  await flushAiAudit();
  // Non-zero until done: gaps left, or scenarios still waiting for the reviewer (e.g. the provider's daily limit).
  if (results.some((r) => r.missing) || pendingReviews > 0) process.exitCode = 1;
}
main();
