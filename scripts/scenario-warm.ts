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
// Model: openai/gpt-oss-20b on Groq (or SCENARIO_MODEL) — never the live app's main model, so its quota is left alone.
import { readFileSync, writeFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const { getStore } = await import("../src/lib/server/store");
  const { flushAiAudit } = await import("../src/lib/server/audit");
  const { warmScenarioBank, seedApproveDrafts, quizModules, scenarioLlm } = await import("../src/lib/server/scenarios");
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

  const results = args.has("--skip-generate") ? [] : await warmScenarioBank(store, llm, { maxSets: sets, log: (l) => console.log(`  ${l}`) });
  console.log("\nScenario bank:");
  for (const r of results) console.log(`  ${r.missing ? "✗" : "✓"} ${r.title.padEnd(32)} +${r.added} new · ${r.calls} AI call(s)${r.missing ? ` · ${r.missing} still missing (re-run to fill)` : ""}`);

  if (!args.has("--no-seed-approve")) {
    const n = await seedApproveDrafts(store);
    console.log(`\nSeed approval: ${n} new draft(s) marked approved by HR (Meera) at demo setup — recorded as review_source "seed".`);
  }
  const bank = await store.all<import("../src/lib/scenarios").ScenarioRow>("scenario_bank");
  const mods = await quizModules(store);
  for (const c of moduleCounts(bank, mods.map((m) => m.id))) console.log(`  ${c.doc_id.padEnd(20)} ${c.approved} approved · ${c.draft} draft · ${c.rejected} rejected`);

  if (args.has("--export")) {
    const rows = bank
      .filter((s) => s.status !== "rejected")
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
      .map(({ id, doc_id, set_no, situation, question, options, answer, model, created_at, edited }) => ({ id, doc_id, set_no, situation, question, options, answer, model, created_at, edited }));
    writeFileSync("src/data/scenarioBank.json", JSON.stringify(rows, null, 1) + "\n");
    console.log(`\nExported ${rows.length} scenarios to src/data/scenarioBank.json`);
  }
  await flushAiAudit();
  if (results.some((r) => r.missing)) process.exitCode = 1;
}
main();
