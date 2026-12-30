// Pre-warms the suggested Ask Pravah questions (the chips) so common demo questions cost nothing live.
// For each demo person and each chip of their role, asks the setup model (SETUP_MODEL, default qwen/qwen3.8-27b —
// never a live model) against the SEED data, and stores the answer in the live cache with a fingerprint of the data it
// used. Live, a chip answer is served from the cache only while re-running its tools gives the same data — so the
// answers stay valid after `npm run db:reset` and are never stale. Document chips go to the role-level cache.
// Stops at SETUP_DEADLINE. Usage: npm run chips:warm [-- --people emp_sneha,emp_vikram] [-- --force]
import { readFileSync } from "node:fs";

for (const line of (() => { try { return readFileSync(".env.local", "utf8").split(/\r?\n/); } catch { return []; } })()) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

async function main() {
  (await import("./setup-guard")).stopAtDeadline("chips:warm");
  const { getStore, freshMemory, memoryStore, loadSnapshot } = await import("../src/lib/server/store");
  const { setupLlm } = await import("../src/lib/server/llm");
  const { cachePeek, cacheSet } = await import("../src/lib/server/ai");
  const { flushAiAudit } = await import("../src/lib/server/audit");
  const { runAssistant } = await import("../src/lib/assistant/run");
  const { SUGGESTED, answerKey, chipEntry, chipHit, chipKey } = await import("../src/lib/assistant/suggested");
  const { AI_LIMITS } = await import("../src/lib/aiUsage");
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const peopleArg = args[args.indexOf("--people") + 1];

  const store = getStore();
  const snap = await loadSnapshot(memoryStore(freshMemory())); // the seed: what the live data is after db:reset
  const llm = setupLlm({ audit: "assistant" });
  console.log(`cache: ${store.mode} · model: ${llm.available ? llm.model : `offline — ${llm.reason}`} · data: seed (DEMO_TODAY ${snap.today})`);
  if (!llm.available) process.exit(1);

  // The brief's five joiners, their managers and buddies, and HR — the people a demo clicks through.
  const brief = ["emp_aarav", "emp_priya", "emp_rohan", "emp_sneha", "emp_kabir"];
  const joiners = snap.employees.filter((e) => brief.includes(e.id));
  const around = new Set(joiners.flatMap((j) => [j.manager_id, j.buddy_id]).filter((x): x is string => !!x));
  const defaults = [...joiners, ...snap.employees.filter((e) => around.has(e.id)), ...snap.employees.filter((e) => e.role === "hr")];
  const people = peopleArg && args.includes("--people") ? snap.employees.filter((e) => peopleArg.split(",").includes(e.id)) : defaults;

  let calls = 0;
  const counted = { ...llm, chat: async (...a: Parameters<typeof llm.chat>) => (calls++, llm.chat(...a)) };
  let warmed = 0;
  let already = 0;
  let skipped = 0;
  const roleDone = new Set<string>();
  for (const me of people) {
    for (const q of SUGGESTED[me.role]) {
      const ctx = { snap, me };
      const chip = chipKey(me.id, q);
      const roleKey = answerKey(me.role, snap.documents, q, snap.faq);
      if (!force && (chipHit(await cachePeek(chip, store), ctx) || (await cachePeek(roleKey, store)))) {
        already++;
        continue;
      }
      if (roleDone.has(roleKey)) continue;
      let reply;
      try {
        reply = await runAssistant(q, [], ctx, counted);
      } catch (e) {
        console.log(`  ✗ ${me.name} · ${q} — ${(e as Error).message.slice(0, 100)}`);
        skipped++;
        continue;
      }
      if (reply.mode !== "ai") {
        console.log(`  ✗ ${me.name} · ${q} — rules answer (${reply.reason ?? "AI offline"}); not cached`);
        skipped++;
        if (/used up|deadline|closed|rate-limited/i.test(reply.reason ?? "")) break;
        continue;
      }
      const docsOnly = reply.tools.length > 0 && reply.tools.every((t) => t.name === "search_docs" && t.ok);
      if (docsOnly && reply.citations.length) {
        await cacheSet(roleKey, "assistant", reply, AI_LIMITS.ANSWER_TTL_HOURS * 14, store);
        roleDone.add(roleKey);
        console.log(`  ✓ ${me.role} · ${q} (document answer, every ${me.role})`);
      } else {
        const entry = chipEntry(reply, ctx, llm.model);
        if (!entry) {
          console.log(`  ✗ ${me.name} · ${q} — not cacheable (a tool failed)`);
          skipped++;
          continue;
        }
        await cacheSet(chip, "assistant", entry, AI_LIMITS.CHIP_TTL_HOURS, store);
        console.log(`  ✓ ${me.name} · ${q}`);
      }
      warmed++;
    }
  }
  await flushAiAudit();
  console.log(`\n${warmed} answers cached, ${already} already cached, ${skipped} not cached · ${calls} model calls (${llm.model}, setup budget)`);
  if (skipped) process.exitCode = 1;
}

main().catch((e) => {
  console.error("chips:warm failed:", (e as Error).message);
  process.exit(1);
});
