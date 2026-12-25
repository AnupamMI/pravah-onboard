// Generates and caches AI knowledge-check questions for every quiz-type document in the CURRENT data source (live
// Supabase when the env is set), one document at a time with retry + backoff on rate limits. Never prints keys.
// Usage: npm run quiz:warm
import { readFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  const { getStore } = await import("../src/lib/server/store");
  const { rawLlm } = await import("../src/lib/server/llm");
  const { warmQuizCache } = await import("../src/lib/server/quiz");
  const store = getStore();
  const llm = rawLlm(); // setup script: not counted against the demo's daily AI budget
  console.log(`source: ${store.mode} · LLM: ${llm.available ? `${llm.name} (${llm.model})` : `offline — ${llm.reason}`}`);
  if (store.mode === "memory") console.log("Note: in-memory store — the cache lives only in this process. Set the Supabase env to warm the live database.");
  const results = await warmQuizCache(store, llm, { log: (l) => console.log(`  ${l}`) });
  console.log("\nAI questions cached:");
  for (const r of results) console.log(`  ${r.status === "failed" ? "✗" : "✓"} ${r.title.padEnd(32)} ${r.status === "failed" ? `bank fallback (${r.error})` : `${r.questions} questions${r.status === "cached" ? " (already cached)" : ""}`}`);
  const failed = results.filter((r) => r.status === "failed").length;
  console.log(`\n${results.length - failed}/${results.length} documents have AI questions cached.`);
  if (failed) process.exitCode = 1;
}
main();
