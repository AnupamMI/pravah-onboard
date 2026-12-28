// Generates and caches AI knowledge-check questions for every quiz-type document in the CURRENT data source (live
// Supabase when the env is set), one document at a time with retry + backoff on rate limits. Never prints keys.
// Usage: npm run quiz:warm
import { readFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  (await import("./setup-guard")).stopAtDeadline("quiz:warm");
  const { getStore } = await import("../src/lib/server/store");
  const { setupLlm } = await import("../src/lib/server/llm");
  const { warmQuizCache } = await import("../src/lib/server/quiz");
  const store = getStore();
  const llm = setupLlm(); // setup script: the small model, untracked — never the live main model's quota
  console.log(`source: ${store.mode} · LLM: ${llm.available ? `${llm.name} (${llm.model})` : `offline — ${llm.reason}`}`);
  if (store.mode === "memory") console.log("Note: in-memory store — the cache lives only in this process. Set the Supabase env to warm the live database.");
  const results = await warmQuizCache(store, llm, { log: (l) => console.log(`  ${l}`) });
  console.log("\nAI questions cached:");
  for (const r of results) console.log(`  ${r.status === "failed" ? "✗" : "✓"} ${r.title.padEnd(32)} ${r.status === "failed" ? `bank fallback (${r.error})` : `${r.questions} questions${r.status === "cached" ? " (already cached)" : ""}`}`);
  const failed = results.filter((r) => r.status === "failed").length;
  console.log(`\n${results.length - failed}/${results.length} documents have AI questions cached.`);

  // 2-minute summaries: one per approved document version (same retry + backoff on rate limits).
  const { generateSummary, summaryKey } = await import("../src/lib/server/summary");
  const { cacheGet, cacheSet } = await import("../src/lib/server/ai");
  const docs = (await store.all<{ id: string; title: string; version: number; approved: boolean; body: string; kind: string; department: string | null; owner: string }>("documents")).filter((d) => d.approved);
  console.log("\n2-minute summaries:");
  let summaryFails = 0;
  for (const doc of docs) {
    const key = summaryKey(doc);
    if (await cacheGet(key, "summaries", store)) {
      console.log(`  ✓ ${doc.title.padEnd(32)} (already cached)`);
      continue;
    }
    let done = false;
    for (let attempt = 1; attempt <= 4 && !done && llm.available; attempt++) {
      try {
        const s = await generateSummary(doc as never, llm);
        await cacheSet(key, "summaries", s, null, store);
        console.log(`  ✓ ${doc.title.padEnd(32)} ${s.points.length} key points`);
        done = true;
      } catch (e) {
        const msg = (e as Error).message;
        if (attempt < 4) await new Promise((r) => setTimeout(r, (/429|rate/i.test(msg) ? 8000 : 2000) * attempt));
        else console.log(`  ✗ ${doc.title.padEnd(32)} rules fallback (${msg.slice(0, 80)})`);
      }
    }
    if (!done) summaryFails++;
  }
  console.log(`\n${docs.length - summaryFails}/${docs.length} documents have AI summaries cached.`);

  // "Who needs attention" insights: one batched call per manager, cached per joiner until the signals change.
  const { warmAttentionInsights } = await import("../src/lib/server/attentionInsights");
  console.log("\nAttention insights:");
  const small = setupLlm();
  console.log(`  model: ${small.available ? small.model : `offline — ${small.reason}`}`);
  const attn = await warmAttentionInsights(store, small, (l) => console.log(`  ${l}`));
  for (const r of attn) console.log(`  ${r.ok === r.joiners ? "✓" : "✗"} ${r.manager.padEnd(32)} ${r.ok}/${r.joiners} joiners`);
  const attnFails = attn.reduce((n, r) => n + r.joiners - r.ok, 0);
  if (failed || summaryFails || attnFails) process.exitCode = 1;
}
main();
