// Data access. Two interchangeable backends behind one tiny table API:
//   • Supabase (Postgres + Realtime) when the URL + secret key are set — the single source of truth;
//   • an in-memory store seeded from src/data/seed.ts otherwise (browsers then poll every 2 s).
// Server-only: the secret key never leaves this module.
import "server-only";
import { publicFaq, type AnonQuestion } from "@/lib/anon";
import { asOf } from "@/lib/timeline";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildSeed } from "@/data/seed";
import type { QuizAttemptSummary, Snapshot } from "@/lib/types";

export type Table =
  | "employees" | "journey_templates" | "template_activities" | "tasks" | "feedback"
  | "nudges" | "agent_messages" | "events" | "documents" | "app_clock" | "quiz_attempts" | "quiz_cache" | "anon_questions";

type Row = Record<string, unknown> & { id?: string | number };

export interface Store {
  mode: "supabase" | "memory";
  all<T>(table: Table): Promise<T[]>;
  insert(table: Table, rows: Row[]): Promise<void>;
  update(table: Table, id: string | number, patch: Row): Promise<void>;
  /** Delete one row by id. Deleting an employee also deletes their tasks, feedback and proposals (FK cascade). */
  remove(table: Table, id: string): Promise<void>;
}

// ------------------------------------------------------------------ Supabase
function supabaseStore(client: SupabaseClient): Store {
  const check = (error: { message: string } | null, what: string) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  return {
    mode: "supabase",
    async all<T>(table: Table) {
      let q = client.from(table).select("*");
      if (table === "events") q = q.order("at", { ascending: false }).limit(60);
      else if (table === "agent_messages") q = q.order("created_at", { ascending: false }).limit(120);
      const { data, error } = await q;
      check(error, `read ${table}`);
      return (data ?? []) as T[];
    },
    async insert(table, rows) {
      if (!rows.length) return;
      const { error } = await client.from(table).insert(rows);
      check(error, `insert ${table}`);
    },
    async update(table, id, patch) {
      const { error } = await client.from(table).update(patch).eq("id", id);
      check(error, `update ${table}`);
    },
    async remove(table, id) {
      if (table === "events") throw new Error("events is append-only");
      const { error } = await client.from(table).delete().eq("id", id);
      check(error, `delete ${table}`);
    },
  };
}

// ------------------------------------------------------------------ In-memory
type Mem = Record<Table, Row[]>;
const g = globalThis as unknown as { __pravahMem?: Mem };

export function freshMemory(): Mem {
  const s = buildSeed();
  const clone = <T>(x: T): T => structuredClone(x);
  return {
    employees: clone(s.employees) as unknown as Row[],
    journey_templates: clone(s.templates) as unknown as Row[],
    template_activities: clone(s.activities) as unknown as Row[],
    tasks: clone(s.tasks) as unknown as Row[],
    feedback: clone(s.feedback) as unknown as Row[],
    documents: clone(s.documents) as unknown as Row[],
    nudges: [],
    agent_messages: [],
    quiz_attempts: [],
    quiz_cache: [],
    anon_questions: clone(s.anon_questions) as unknown as Row[],
    events: [{ id: "ev_seed", actor: "system", action: "seed", entity: "database", entity_id: "all", before: null, after: { tasks: s.tasks.length }, at: new Date().toISOString(), source: null }],
    app_clock: [{ id: 1, today: s.today }],
  };
}

export function memoryStore(mem: Mem): Store {
  // Newest first; rows are reversed before the (stable) sort so same-millisecond ties keep insertion order.
  const newest = (table: Table, rows: Row[]) => {
    if (table === "events") return [...rows].reverse().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 60);
    if (table === "agent_messages") return [...rows].reverse().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 120);
    return rows;
  };
  return {
    mode: "memory",
    async all<T>(table: Table) {
      return structuredClone(newest(table, mem[table])) as T[];
    },
    async insert(table, rows) {
      for (const r of rows) {
        const row = { ...r };
        if (row.id === undefined) row.id = crypto.randomUUID();
        if (table === "events" && !row.at) row.at = new Date().toISOString();
        if ((table === "feedback" || table === "nudges" || table === "agent_messages") && !row.created_at) row.created_at = new Date().toISOString();
        mem[table].push(structuredClone(row));
      }
    },
    async update(table, id, patch) {
      if (table === "events") throw new Error("events is append-only");
      const row = mem[table].find((r) => r.id === id);
      if (!row) throw new Error(`update ${table}: ${id} not found`);
      Object.assign(row, structuredClone(patch));
    },
    async remove(table, id) {
      if (table === "events") throw new Error("events is append-only");
      mem[table] = mem[table].filter((r) => r.id !== id);
      if (table === "employees") {
        // Same as the Postgres ON DELETE CASCADE rules.
        for (const t of ["tasks", "feedback", "nudges", "quiz_attempts"] as const) mem[t] = mem[t].filter((r) => r.employee_id !== id);
      }
    },
  };
}

let cached: Store | undefined;

export function getStore(): Store {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && secret) {
    cached = supabaseStore(createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } }));
  } else {
    g.__pravahMem ??= freshMemory();
    cached = memoryStore(g.__pravahMem);
  }
  return cached;
}

export async function loadSnapshot(store: Store = getStore()): Promise<Snapshot> {
  const [employees, templates, activities, tasks, feedback, nudges, events, agent_messages, documents, clock, attempts, questions] = await Promise.all([
    store.all<Snapshot["employees"][number]>("employees"),
    store.all<Snapshot["templates"][number]>("journey_templates"),
    store.all<Snapshot["activities"][number]>("template_activities"),
    store.all<Snapshot["tasks"][number]>("tasks"),
    store.all<Snapshot["feedback"][number]>("feedback"),
    store.all<Snapshot["nudges"][number]>("nudges"),
    store.all<Snapshot["events"][number]>("events"),
    store.all<Snapshot["agent_messages"][number]>("agent_messages"),
    store.all<Snapshot["documents"][number]>("documents"),
    store.all<{ today: string }>("app_clock"),
    store.all<QuizAttemptSummary & { questions?: unknown; answers?: unknown }>("quiz_attempts"),
    store.all<AnonQuestion>("anon_questions"),
  ]);
  const today = String(clock[0]?.today ?? "").slice(0, 10);
  // Time travel: hide everything stamped after the simulated date (src/lib/timeline.ts).
  return asOf({
    today,
    mode: store.mode,
    employees,
    templates,
    activities: activities.sort((a, b) => a.seq - b.seq),
    tasks: tasks.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id)),
    feedback: feedback.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    nudges: nudges.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    events,
    agent_messages,
    documents,
    // Questions and correct answers never leave the server: the snapshot carries scores only.
    quiz_attempts: attempts
      .filter((a) => a.submitted_at)
      .map(({ id, task_id, employee_id, score, total, passed, duration_s, source, reflection, on_date, submitted_at, signals }) => ({ id, task_id, employee_id, score, total, passed, duration_s, source, reflection, on_date: String(on_date).slice(0, 10), submitted_at, signals: signals ?? null }))
      .sort((a, b) => String(b.submitted_at ?? "").localeCompare(String(a.submitted_at ?? ""))),
    // Anonymous questions: only HR's public answers reach the snapshot (everything else stays on the server).
    faq: publicFaq(questions, today),
  });
}
