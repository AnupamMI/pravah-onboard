// Dev check: subscribes with the PUBLISHABLE key (like a browser), makes a write through the API,
// and reports whether Realtime delivered it and how fast. Usage: npx tsx scripts/check-realtime.ts [baseUrl]
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const base = process.argv[2] ?? "http://localhost:3000";
const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);

async function main() {
// anon must not be able to write
const { error: writeErr } = await client.from("tasks").update({ status: "completed" }).eq("id", "emp_sneha__posh_pii").select();
const { data: after } = await client.from("tasks").select("status").eq("id", "emp_sneha__posh_pii").single();
console.log(`anon write blocked: ${after?.status !== "completed" ? "yes" : "NO"}${writeErr ? ` (${writeErr.message})` : ""}`);

let sent = 0;
const timeout = setTimeout(() => { console.log("realtime: NO event within 15 s"); process.exit(1); }, 15000);
client
  .channel("check")
  .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, (p) => {
    console.log(`realtime: received ${p.eventType} on tasks after ${Date.now() - sent} ms`);
    clearTimeout(timeout);
    process.exit(0);
  })
  .subscribe(async (status, err) => {
    console.log(`channel: ${status}${err ? ` ${err.message}` : ""}`);
    if (status !== "SUBSCRIBED") return;
    await new Promise((r) => setTimeout(r, 1500)); // let the server finish wiring postgres_changes
    const { data: cur } = await client.from("tasks").select("status").eq("id", "emp_sneha__posh_pii").single();
    const next = cur?.status === "in_progress" ? "not_started" : "in_progress"; // always a real change
    sent = Date.now();
    const res = await fetch(`${base}/api/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorId: "emp_sneha", taskId: "emp_sneha__posh_pii", status: next, source: "check" }) });
    console.log(`api write: ${res.status}`);
  });
}

main();
