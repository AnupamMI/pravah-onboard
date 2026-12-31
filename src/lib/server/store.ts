// Data access. Two interchangeable backends behind one tiny table API:
//   • Supabase (Postgres + Realtime) when the URL + secret key are set — the single source of truth;
//   • an in-memory store seeded from src/data/seed.ts otherwise (browsers then poll every 2 s).
// Server-only: the secret key never leaves this module.
import "server-only";
import { publicFaq, type AnonQuestion } from "@/lib/anon";
import { asOf } from "@/lib/timeline";
import { requestPreview } from "./requestPreview";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildSeed } from "@/data/seed";
import { PAST_COHORT } from "@/data/pastCohort";
import { seedScenarioBank } from "@/data/scenarioSeed";
import type { DemoSeed } from "@/data/seedPayload";
import type { ExitRecord, Meeting, PodMember, PolicyVersion, PrejoinDoc, Pulse, QuizAttemptSummary, Snapshot } from "@/lib/types";

/** Postgres returns dates as full timestamps and times as HH:MM:SS: keep YYYY-MM-DD and HH:MM like the seed. */
const normaliseMeeting = (m: Meeting): Meeting => ({
  ...m,
  date: String(m.date).slice(0, 10),
  start_time: String(m.start_time).slice(0, 5),
  end_time: String(m.end_time).slice(0, 5),
  done_on: m.done_on ? String(m.done_on).slice(0, 10) : null,
  rescheduled_on: m.rescheduled_on ? String(m.rescheduled_on).slice(0, 10) : null,
  created_on: m.created_on ? String(m.created_on).slice(0, 10) : null,
  attendee_ids: m.attendee_ids ?? [],
});

export type Table =
  | "employees" | "journey_templates" | "template_activities" | "tasks" | "feedback"
  | "nudges" | "agent_messages" | "events" | "documents" | "app_clock" | "quiz_attempts" | "quiz_cache" | "scenario_bank" | "anon_questions"
  | "pulses" | "ai_usage" | "ai_cache" | "ai_calls" | "pod_members" | "exits" | "exit_surveys" | "relocations" | "arrival_checkins"
  | "issued_documents" | "policy_versions" | "prejoin_documents"
  | "circle_profiles" | "circle_intros" | "circle_posts" | "circle_reports" | "meetings" | "app_settings" | "ai_drafts" | "past_cohort" | "learning_plans" | "reward_events"
  | "hrms_events" | "ai_briefs" | "cohort_questions" | "doc_summaries";

type Row = Record<string, unknown> & { id?: string | number };
/** Where a meeting must still be for a write to go ahead (its slot, and optionally its status). */
export type MeetingExpect = { date: string; start: string; end: string; status?: string };

/** AI audit rows: the newest this many are read (the audit page and its tiles); memory mode keeps a few more. */
export const AI_CALLS_READ = 500;
const AI_CALLS_KEEP_MEMORY = 2000;

export interface Store {
  mode: "supabase" | "memory";
  all<T>(table: Table): Promise<T[]>;
  insert(table: Table, rows: Row[]): Promise<void>;
  update(table: Table, id: string | number, patch: Row): Promise<void>;
  /** Delete one row by id. Deleting an employee also deletes their tasks, feedback and proposals (FK cascade). */
  remove(table: Table, id: string): Promise<void>;
  /** One row by id (null if missing). */
  get<T>(table: Table, id: string): Promise<T | null>;
  /** Insert or replace one row by id. */
  upsert(table: Table, row: Row): Promise<void>;
  /** Atomically add to today's AI usage counters (one row per day + key). */
  bumpUsage(day: string, key: string, delta: UsageDelta): Promise<void>;
  /** Atomically count one use of a daily limit: the new count, or null if `limit` was already reached (nothing counted). */
  takeUsage(day: string, key: string, limit: number): Promise<number | null>;
  /** The nightly demo reset (same as db:reset for the demo data, one transaction): every demo table back to the seed;
   *  quiz_cache, scenario_bank (a person's own review kept), ai_cache, ai_usage and ai_calls survive. */
  resetDemo(seed: DemoSeed): Promise<{ tasks: number; employees: number; today: string }>;
  // Atomic writes (one transaction each; see supabase/migrations/010_atomic_writes.sql). A row that changed since the
  // caller read it → StoreConflict, and nothing is written.
  /** Task status change + its event, if the task's status is still `expected`. */
  updateTaskStatus(taskId: string, expected: string, patch: Row, event: EventRow): Promise<void>;
  /** Feedback row + its event; `onceUntil`: fail if this joiner already has this kind by that date; `task`: the survey task it completes. */
  addFeedback(input: { feedback: Row; event: EventRow; onceUntil?: string | null; task?: { id: string; expected: string; patch: Row; event: EventRow } | null }): Promise<void>;
  /** Approval decision: nudge patch (if still `expected`) + plan-change task inserts and moves + all their events.
   *  podRelease: an approved "release the pod seat" removes that joiner's pod membership in the same transaction. */
  decideNudge(input: { nudgeId: string; expected: string; patch: Row; taskInserts?: Row[]; taskUpdates?: { id: string; expected: string; patch: Row }[]; events: EventRow[]; podRelease?: string | null }): Promise<void>;
  /** Reschedule decision (approve or dismiss): decideNudge + the meeting patch, if the meeting is still at `meeting.expected`. */
  decideReschedule(input: { nudgeId: string; expected: string; patch: Row; taskUpdates?: { id: string; expected: string; patch: Row }[]; events: EventRow[]; meeting: { id: string; expected: MeetingExpect; patch: Row } }): Promise<void>;
  /** A meeting change (postpone request, mark done) + its event, if the meeting is still at `expected`. */
  writeMeeting(input: { id: string; expected: MeetingExpect; patch: Row; event: EventRow }): Promise<void>;
  /** Exit raised or withdrawn: the exit row (if its status is still `expected`: "none" = no active exit) + task closes /
   *  restores (each still at its expected status) + exit-task inserts / deletes + events. */
  writeExit(input: { employeeId: string; expected: "none" | "active"; exit: Row; taskUpdates: { id: string; expected: string; patch: Row }[]; taskInserts: Row[]; taskDeletes: string[]; events: EventRow[] }): Promise<void>;
  /** Anonymous exit survey: the survey row (no person id) + the joiner's survey task (if still `expected`) + its event. */
  submitExitSurvey(input: { survey: Row; task: { id: string; expected: string; patch: Row } | null; event: EventRow | null }): Promise<void>;
  /** Knowledge-check submission: the attempt (if not submitted yet) + on a pass the task (if still `task.expected`) + the event. */
  submitQuiz(input: { attemptId: string; attemptPatch: Row; task: { id: string; expected: string; patch: Row } | null; event: EventRow }): Promise<void>;
  /** An agent run's results: closes + refreshes (only proposals still open) + inserts (no open duplicate) + board messages + events. */
  writeAgentRun(input: { closes: { id: string; patch: Row }[]; updates: { id: string; patch: Row }[]; inserts: Row[]; messages: Row[]; events: EventRow[] }): Promise<void>;
  /** Issue a letter: the letter (unique per joiner + type, unique reference / code) + optionally the exit task it completes + the event. */
  issueLetter(input: { letter: Row; task: { id: string; expected: string; patch: Row } | null; event: EventRow }): Promise<void>;
  /** Publish a policy version: the version row (unique) + superseded ack tasks closed + new ack tasks + events. */
  publishPolicy(input: { version: Row; taskUpdates: { id: string; expected: string; patch: Row }[]; taskInserts: Row[]; events: EventRow[] }): Promise<void>;
  /** Pre-joining document status, if still `expected` ("not_submitted" = no row); row null = back to not submitted. */
  prejoinWrite(input: { id: string; expected: string; row: Row | null; event: EventRow }): Promise<void>;
  /** Joiner Circle: one write + its event, atomically (see circle_write in 017_circle.sql). Stale or duplicate → StoreConflict. */
  circleWrite(input: { op: CircleOp; row: Row; expected: string | null; event: EventRow }): Promise<void>;
}

export type CircleOp = "profile" | "intro_new" | "intro_decide" | "post" | "report" | "moderate";

export interface EventRow {
  actor: string;
  action: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
  source: string | null;
  on_date: string;
}

/** The row changed since it was read (or a once-only answer already exists). Nothing was written. */
export class StoreConflict extends Error {
  conflict = true;
}

export interface UsageDelta {
  calls?: number;
  cache_hits?: number;
  tokens_in?: number;
  tokens_out?: number;
  fallbacks?: number;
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
      else if (table === "ai_calls") q = q.order("at", { ascending: false }).limit(AI_CALLS_READ);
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
    async get<T>(table: Table, id: string) {
      const { data, error } = await client.from(table).select("*").eq("id", id).maybeSingle();
      check(error, `read ${table}`);
      return (data ?? null) as T | null;
    },
    async upsert(table, row) {
      const { error } = await client.from(table).upsert(row);
      check(error, `upsert ${table}`);
    },
    async bumpUsage(day, key, d) {
      const { error } = await client.rpc("ai_usage_bump", { p_day: day, p_key: key, p_calls: d.calls ?? 0, p_hits: d.cache_hits ?? 0, p_in: d.tokens_in ?? 0, p_out: d.tokens_out ?? 0, p_fallbacks: d.fallbacks ?? 0 });
      check(error, "bump ai_usage");
    },
    async takeUsage(day, key, limit) {
      const { data, error } = await client.rpc("ai_usage_take", { p_day: day, p_key: key, p_limit: limit });
      check(error, "take ai_usage");
      return data === null || data === undefined ? null : Number(data);
    },
    async resetDemo(seed) {
      const { data, error } = await client.rpc("demo_reset", { p: seed });
      if (error && /demo_reset/.test(error.message) && /(find|exist)/i.test(error.message)) throw new Error("demo_reset() is missing — apply supabase/migrations/019_demo_reset.sql");
      check(error, "demo reset");
      const r = (data ?? {}) as { tasks?: number; employees?: number; today?: string };
      return { tasks: Number(r.tasks ?? 0), employees: Number(r.employees ?? 0), today: String(r.today ?? "") };
    },
    async updateTaskStatus(taskId, expected, patch, event) {
      rpcCheck(await client.rpc("update_task_status", { p_task_id: taskId, p_expected_status: expected, p_patch: patch, p_event: event }), "update task");
    },
    async addFeedback({ feedback, event, onceUntil, task }) {
      rpcCheck(
        await client.rpc("add_feedback_atomic", {
          p_feedback: feedback,
          p_event: event,
          p_once_until: onceUntil ?? null,
          p_task_id: task?.id ?? null,
          p_task_expected: task?.expected ?? null,
          p_task_patch: task?.patch ?? null,
          p_task_event: task?.event ?? null,
        }),
        "add feedback",
      );
    },
    async decideNudge({ nudgeId, expected, patch, taskInserts = [], taskUpdates = [], events, podRelease = null }) {
      rpcCheck(
        await client.rpc("decide_nudge", { p_nudge_id: nudgeId, p_expected_status: expected, p_patch: patch, p_task_inserts: taskInserts, p_task_updates: taskUpdates.map((u) => ({ id: u.id, expected_status: u.expected, patch: u.patch })), p_events: events, p_pod_release: podRelease }),
        "decide proposal",
      );
    },
    async decideReschedule({ nudgeId, expected, patch, taskUpdates = [], events, meeting }) {
      rpcCheck(
        await client.rpc("decide_reschedule", {
          p_nudge_id: nudgeId,
          p_expected_status: expected,
          p_patch: patch,
          p_task_updates: taskUpdates.map((u) => ({ id: u.id, expected_status: u.expected, patch: u.patch })),
          p_events: events,
          p_meeting_id: meeting.id,
          p_meeting_expected: meeting.expected,
          p_meeting_patch: meeting.patch,
        }),
        "decide reschedule",
      );
    },
    async writeMeeting({ id, expected, patch, event }) {
      rpcCheck(await client.rpc("meeting_write", { p_id: id, p_expected: expected, p_patch: patch, p_event: event }), "meeting");
    },
    async writeExit({ employeeId, expected, exit, taskUpdates, taskInserts, taskDeletes, events }) {
      rpcCheck(
        await client.rpc("exit_write", { p_employee_id: employeeId, p_expected: expected, p_exit: exit, p_task_updates: taskUpdates.map((u) => ({ id: u.id, expected_status: u.expected, patch: u.patch })), p_task_inserts: taskInserts, p_task_deletes: taskDeletes, p_events: events }),
        "write exit",
      );
    },
    async submitExitSurvey({ survey, task, event }) {
      rpcCheck(await client.rpc("submit_exit_survey", { p_survey: survey, p_task_id: task?.id ?? null, p_task_expected: task?.expected ?? null, p_task_patch: task?.patch ?? null, p_event: event }), "submit exit survey");
    },
    async submitQuiz({ attemptId, attemptPatch, task, event }) {
      rpcCheck(await client.rpc("submit_quiz_attempt", { p_attempt_id: attemptId, p_attempt_patch: attemptPatch, p_task_id: task?.id ?? null, p_task_expected: task?.expected ?? null, p_task_patch: task?.patch ?? null, p_event: event }), "submit knowledge check");
    },
    async writeAgentRun({ closes, updates, inserts, messages, events }) {
      rpcCheck(await client.rpc("agent_write_run", { p_closes: closes, p_updates: updates, p_inserts: inserts, p_messages: messages, p_events: events }), "write agent run");
    },
    async issueLetter({ letter, task, event }) {
      rpcCheck(await client.rpc("issue_letter", { p_doc: letter, p_task_id: task?.id ?? null, p_task_expected: task?.expected ?? null, p_task_patch: task?.patch ?? null, p_event: event }), "issue letter");
    },
    async publishPolicy({ version, taskUpdates, taskInserts, events }) {
      rpcCheck(await client.rpc("publish_policy", { p_version: version, p_task_updates: taskUpdates.map((u) => ({ id: u.id, expected_status: u.expected, patch: u.patch })), p_task_inserts: taskInserts, p_events: events }), "publish policy");
    },
    async prejoinWrite({ id, expected, row, event }) {
      rpcCheck(await client.rpc("prejoin_write", { p_id: id, p_expected: expected, p_row: row, p_event: event }), "pre-joining document");
    },
    async circleWrite({ op, row, expected, event }) {
      rpcCheck(await client.rpc("circle_write", { p_op: op, p_row: row, p_expected: expected, p_event: event }), "circle");
    },
  };
}

/** P0409 (raised by the atomic functions) → StoreConflict; anything else → a plain error. */
function rpcCheck(res: { error: { message: string; code?: string } | null }, what: string) {
  if (!res.error) return;
  if (res.error.code === "P0409") throw new StoreConflict(res.error.message);
  throw new Error(`${what}: ${res.error.message}`);
}

// ------------------------------------------------------------------ In-memory
type Mem = Record<Table, Row[]>;
/** What a demo reset (db:reset, the nightly reset) keeps: AI output, real quota use and the AI audit. */
export const RESET_KEEPS = new Set<Table>(["quiz_cache", "scenario_bank", "ai_cache", "ai_usage", "ai_calls", "past_cohort", "doc_summaries"]);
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
    quiz_attempts: clone(s.quiz_attempts) as unknown as Row[],
    pulses: clone(s.pulses) as unknown as Row[],
    pod_members: clone(s.pod_members) as unknown as Row[],
    exits: [],
    exit_surveys: [],
    relocations: clone(s.relocations) as unknown as Row[],
    arrival_checkins: clone(s.arrival_checkins) as unknown as Row[],
    meetings: clone(s.meetings) as unknown as Row[],
    ai_drafts: clone(s.ai_drafts) as unknown as Row[],
    // Fictional earlier cohort (demo data): static, the same rows as migration 027.
    past_cohort: clone(PAST_COHORT) as unknown as Row[],
    // Saved AI learning plans (made on demand; none in the seed).
    learning_plans: [],
    // Outcome learning: strategy choices and their rewards (written by the agents and the reward hooks).
    reward_events: [],
    // Prompt 6: HRMS new-hire events, briefs (morning, skip-level, cohort themes), anonymous CEO-session questions
    // (seeded) and document summaries (an AI cache, kept by the reset).
    hrms_events: [],
    ai_briefs: [],
    cohort_questions: clone(s.cohort_questions) as unknown as Row[],
    doc_summaries: [],
    issued_documents: [],
    policy_versions: [],
    prejoin_documents: [],
    circle_profiles: [],
    circle_intros: [],
    circle_posts: [],
    circle_reports: [],
    ai_usage: [],
    ai_cache: [],
    ai_calls: [],
    quiz_cache: [],
    scenario_bank: seedScenarioBank() as unknown as Row[],
    anon_questions: clone(s.anon_questions) as unknown as Row[],
    events: [{ id: "ev_seed", actor: "system", action: "seed", entity: "database", entity_id: "all", before: null, after: { tasks: s.tasks.length }, at: new Date().toISOString(), source: null }],
    app_clock: [{ id: 1, today: s.today }],
    // One row: HR's Autopilot switch, off (migration 024). The reset puts it back to this.
    app_settings: [{ id: 1, autopilot: false, updated_by: null, updated_at: null }],
  };
}

export function memoryStore(mem: Mem): Store {
  // Newest first; rows are reversed before the (stable) sort so same-millisecond ties keep insertion order.
  const newest = (table: Table, rows: Row[]) => {
    if (table === "events") return [...rows].reverse().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 60);
    if (table === "agent_messages") return [...rows].reverse().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 120);
    if (table === "ai_calls") return [...rows].reverse().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, AI_CALLS_READ);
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
      if (table === "ai_calls" && mem.ai_calls.length > AI_CALLS_KEEP_MEMORY) mem.ai_calls.splice(0, mem.ai_calls.length - AI_CALLS_KEEP_MEMORY);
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
        for (const t of ["tasks", "feedback", "nudges", "quiz_attempts", "pulses", "pod_members", "exits", "relocations", "arrival_checkins", "issued_documents", "prejoin_documents", "circle_profiles"] as const) mem[t] = mem[t].filter((r) => r.employee_id !== id);
        mem.meetings = mem.meetings.filter((r) => r.joiner_id !== id);
        mem.ai_drafts = mem.ai_drafts.filter((r) => r.joiner_id !== id);
        mem.learning_plans = mem.learning_plans.filter((r) => r.joiner_id !== id);
        mem.reward_events = mem.reward_events.filter((r) => r.joiner_id !== id);
        mem.hrms_events = mem.hrms_events.map((r) => (r.joiner_id === id ? { ...r, joiner_id: null } : r));
        mem.circle_intros = mem.circle_intros.filter((r) => r.from_id !== id && r.to_id !== id);
        const gone = new Set(mem.circle_posts.filter((r) => r.author_id === id).map((r) => r.id));
        mem.circle_posts = mem.circle_posts.filter((r) => !gone.has(r.id as string) && !gone.has(r.parent_id as string));
        mem.circle_reports = mem.circle_reports.filter((r) => r.reporter_id !== id && mem.circle_posts.some((p) => p.id === r.post_id));
      }
    },
    async get<T>(table: Table, id: string) {
      const row = mem[table].find((r) => r.id === id);
      return row ? (structuredClone(row) as T) : null;
    },
    async upsert(table, row) {
      const i = mem[table].findIndex((r) => r.id === row.id);
      if (i >= 0) mem[table][i] = structuredClone(row);
      else mem[table].push(structuredClone(row));
    },
    async bumpUsage(day, key, d) {
      const id = `${day}|${key}`;
      let row = mem.ai_usage.find((r) => r.id === id);
      if (!row) {
        row = { id, day, key, calls: 0, cache_hits: 0, tokens_in: 0, tokens_out: 0, fallbacks: 0 };
        mem.ai_usage.push(row);
      }
      for (const k of ["calls", "cache_hits", "tokens_in", "tokens_out", "fallbacks"] as const) row[k] = Number(row[k] ?? 0) + (d[k] ?? 0);
    },
    // Check and count with no await in between, like the Postgres function.
    async takeUsage(day, key, limit) {
      const id = `${day}|${key}`;
      let row = mem.ai_usage.find((r) => r.id === id);
      if (limit <= 0 || Number(row?.calls ?? 0) >= limit) return null;
      if (!row) {
        row = { id, day, key, calls: 0, cache_hits: 0, tokens_in: 0, tokens_out: 0, fallbacks: 0 };
        mem.ai_usage.push(row);
      }
      row.calls = Number(row.calls ?? 0) + 1;
      return Number(row.calls);
    },
    async resetDemo(seed) {
      const fresh = freshMemory();
      for (const t of Object.keys(fresh) as Table[]) if (!RESET_KEEPS.has(t)) mem[t] = fresh[t];
      mem.app_clock = [{ id: 1, today: seed.today }];
      mem.events = [{ id: `ev_${crypto.randomUUID().slice(0, 8)}`, actor: "system", action: "seed", entity: "database", entity_id: "all", before: null, after: { tasks: mem.tasks.length, by: "nightly reset" }, at: new Date().toISOString(), source: null }];
      // The scenario bank's review state goes back to the seed approval, as seed.sql does; a person's own decision stays.
      for (const r of mem.scenario_bank) {
        if (r.review_source === "person") continue;
        if (r.ai_review === "fail") Object.assign(r, { status: "draft", review_source: null, reviewed_by: null, reviewed_at: null });
        else Object.assign(r, { status: "approved", review_source: "seed", reviewed_by: seed.approver, reviewed_at: new Date().toISOString() });
      }
      return { tasks: mem.tasks.length, employees: mem.employees.length, today: seed.today };
    },
    // The atomic writes: every check runs first, then every write, with no await in between — so, like the Postgres
    // functions, either all rows are written or none, and no other request can slip in between check and write.
    async updateTaskStatus(taskId, expected, patch, event) {
      const task = expectTask(taskId, expected);
      checkEvent(event);
      Object.assign(task, structuredClone(patch));
      appendEvents([event]);
    },
    async addFeedback({ feedback, event, onceUntil, task }) {
      checkEvent(event);
      if (task) checkEvent(task.event);
      if (onceUntil && mem.feedback.some((f) => f.employee_id === feedback.employee_id && f.kind === feedback.kind && String(f.created_at).slice(0, 10) <= onceUntil)) throw new StoreConflict("conflict: already answered");
      if (mem.feedback.some((f) => f.id === feedback.id)) throw new Error(`insert feedback: ${String(feedback.id)} exists`);
      const t = task ? expectTask(task.id, task.expected) : null;
      mem.feedback.push(structuredClone({ ...feedback, created_at: feedback.created_at ?? new Date().toISOString() }));
      appendEvents([event]);
      if (t && task) {
        Object.assign(t, structuredClone(task.patch));
        appendEvents([task.event]);
      }
    },
    async decideNudge({ nudgeId, expected, patch, taskInserts = [], taskUpdates = [], events, podRelease = null }) {
      const nudge = mem.nudges.find((n) => n.id === nudgeId);
      if (!nudge) throw new Error(`proposal not found: ${nudgeId}`);
      if (nudge.status !== expected) throw new StoreConflict(`conflict: proposal ${nudgeId} is ${String(nudge.status)}, expected ${expected}`);
      if (taskInserts.some((r) => mem.tasks.some((t) => t.id === r.id))) throw new StoreConflict("conflict: a planned task already exists");
      const moved = taskUpdates.map((u) => [expectTask(u.id, u.expected), u.patch] as const);
      events.forEach(checkEvent);
      Object.assign(nudge, structuredClone(patch));
      for (const r of taskInserts) mem.tasks.push(structuredClone(r));
      for (const [t, p] of moved) Object.assign(t, structuredClone(p));
      if (podRelease) mem.pod_members = mem.pod_members.filter((m) => m.employee_id !== podRelease);
      appendEvents(events);
    },
    async decideReschedule({ nudgeId, expected, patch, taskUpdates = [], events, meeting }) {
      const nudge = mem.nudges.find((n) => n.id === nudgeId);
      if (!nudge) throw new Error(`proposal not found: ${nudgeId}`);
      const m = expectMeeting(meeting.id, meeting.expected);
      if (nudge.status !== expected) throw new StoreConflict(`conflict: proposal ${nudgeId} is ${String(nudge.status)}, expected ${expected}`);
      expectSlotFree(m, meeting.patch);
      const moved = taskUpdates.map((u) => [expectTask(u.id, u.expected), u.patch] as const);
      events.forEach(checkEvent);
      Object.assign(nudge, structuredClone(patch));
      for (const [t, p] of moved) Object.assign(t, structuredClone(p));
      Object.assign(m, structuredClone(meeting.patch));
      appendEvents(events);
    },
    async writeMeeting({ id, expected, patch, event }) {
      const m = expectMeeting(id, expected);
      checkEvent(event);
      Object.assign(m, structuredClone(patch));
      appendEvents([event]);
    },
    async writeExit({ employeeId, expected, exit, taskUpdates, taskInserts, taskDeletes, events }) {
      const cur = mem.exits.find((x) => x.id === employeeId);
      const curStatus = cur?.status === "active" ? "active" : "none";
      if (curStatus !== expected) throw new StoreConflict(`conflict: exit for ${employeeId} is ${curStatus}, expected ${expected}`);
      const moved = taskUpdates.map((u) => [expectTask(u.id, u.expected), u.patch] as const);
      if (taskInserts.some((r) => mem.tasks.some((t) => t.id === r.id))) throw new StoreConflict("conflict: an exit task already exists");
      events.forEach(checkEvent);
      const i = mem.exits.findIndex((x) => x.id === employeeId);
      if (i >= 0) mem.exits[i] = structuredClone(exit);
      else mem.exits.push(structuredClone(exit));
      for (const [t, p] of moved) Object.assign(t, structuredClone(p));
      mem.tasks = mem.tasks.filter((t) => !taskDeletes.includes(String(t.id)));
      for (const r of taskInserts) mem.tasks.push(structuredClone(r));
      appendEvents(events);
    },
    async submitExitSurvey({ survey, task, event }) {
      const t = task ? expectTask(task.id, task.expected) : null;
      if (event) checkEvent(event);
      if ("employee_id" in survey || "author_id" in survey) throw new Error("exit surveys carry no person id");
      mem.exit_surveys.push(structuredClone(survey));
      if (t && task) Object.assign(t, structuredClone(task.patch));
      if (event) appendEvents([event]);
    },
    async submitQuiz({ attemptId, attemptPatch, task, event }) {
      const attempt = mem.quiz_attempts.find((a) => a.id === attemptId);
      if (!attempt) throw new Error(`attempt not found: ${attemptId}`);
      if (attempt.submitted_at) throw new StoreConflict("conflict: attempt already submitted");
      const t = task ? expectTask(task.id, task.expected) : null;
      checkEvent(event);
      Object.assign(attempt, structuredClone(attemptPatch));
      if (t && task) Object.assign(t, structuredClone(task.patch));
      appendEvents([event]);
    },
    async writeAgentRun({ closes, updates, inserts, messages, events }) {
      const closing = closes.map((c) => [expectNudge(c.id), c.patch] as const);
      const refreshing = updates.map((u) => {
        const n = expectNudge(u.id);
        if (n.draft_source !== "edited") return [n, u.patch] as const;
        const rest = { ...u.patch }; // a human edit is never overwritten
        delete rest.draft_text;
        delete rest.draft_source;
        return [n, rest] as const;
      });
      // The open-proposal unique key, as it will be after the closes.
      const key = (r: Row) => `${String(r.employee_id)}|${String(r.task_id ?? "")}|${String(r.reason)}`;
      const closingIds = new Set(closes.map((c) => c.id));
      const open = new Set(mem.nudges.filter((n) => n.status === "proposed" && !closingIds.has(String(n.id))).map(key));
      for (const r of inserts) {
        if (open.has(key(r))) throw new StoreConflict("conflict: an open proposal with the same key already exists");
        open.add(key(r));
      }
      for (const m of messages) for (const k of ["run_id", "from_agent", "to_agent"] as const) if (!m[k]) throw new Error(`insert agent_messages: ${k} is required`);
      events.forEach(checkEvent);
      for (const [n, p] of [...closing, ...refreshing]) Object.assign(n, structuredClone(p));
      for (const r of inserts) mem.nudges.push(structuredClone(r));
      for (const m of messages) mem.agent_messages.push(structuredClone({ ...m, id: m.id ?? crypto.randomUUID(), created_at: m.created_at ?? new Date().toISOString() }));
      appendEvents(events);
    },
    async issueLetter({ letter, task, event }) {
      const L = mem.issued_documents;
      if (L.some((x) => x.id === letter.id || x.ref_no === letter.ref_no || x.verification_code === letter.verification_code)) throw new StoreConflict("conflict: this letter was just issued, or its reference number was just used");
      for (const k of ["employee_id", "type", "ref_no", "verification_code", "title", "body", "issued_at", "issued_by", "issuer", "signer"] as const) if (!letter[k]) throw new Error(`insert issued_documents: ${k} is required`);
      const t = task ? expectTask(task.id, task.expected) : null;
      checkEvent(event);
      L.push(structuredClone(letter));
      if (t && task) Object.assign(t, structuredClone(task.patch));
      appendEvents([event]);
    },
    async publishPolicy({ version, taskUpdates, taskInserts, events }) {
      if (mem.policy_versions.some((v) => v.id === version.id || (v.doc_id === version.doc_id && v.version === version.version))) throw new StoreConflict("conflict: this policy version was just published");
      const moved = taskUpdates.map((u) => [expectTask(u.id, u.expected), u.patch] as const);
      if (taskInserts.some((r) => mem.tasks.some((t) => t.id === r.id))) throw new StoreConflict("conflict: an acknowledgement task already exists");
      events.forEach(checkEvent);
      mem.policy_versions.push(structuredClone(version));
      for (const [t, p] of moved) Object.assign(t, structuredClone(p));
      for (const r of taskInserts) mem.tasks.push(structuredClone(r));
      appendEvents(events);
    },
    async prejoinWrite({ id, expected, row, event }) {
      const i = mem.prejoin_documents.findIndex((x) => x.id === id);
      const cur = i >= 0 ? String(mem.prejoin_documents[i].status) : "not_submitted";
      if (cur !== expected) throw new StoreConflict(`conflict: ${id} is ${cur}, expected ${expected}`);
      if (row) for (const k of Object.keys(row)) if (!["id", "employee_id", "kind", "status", "submitted_on", "checked_by", "checked_on"].includes(k)) throw new Error(`prejoin_documents has no column ${k}`);
      checkEvent(event);
      if (!row) mem.prejoin_documents = mem.prejoin_documents.filter((x) => x.id !== id);
      else if (i >= 0) mem.prejoin_documents[i] = structuredClone(row);
      else mem.prejoin_documents.push(structuredClone(row));
      appendEvents([event]);
    },
    async circleWrite({ op, row, expected, event }) {
      checkEvent(event);
      const cols: Partial<Record<CircleOp, string[]>> = {
        profile: ["employee_id", "opted_in", "area_id", "area_text", "commute_mode", "hometown", "interests", "updated_on"],
        intro_new: ["id", "from_id", "to_id", "reason", "status", "created_on", "decided_on"],
        post: ["id", "kind", "cohort", "parent_id", "author_id", "title", "body", "created_on", "expires_on", "status", "screen", "hidden_by", "hidden_reason", "reports", "board_queue"],
      };
      for (const k of Object.keys(row)) if (cols[op] && !cols[op]!.includes(k)) throw new Error(`circle ${op}: no column ${k}`);
      if (op === "profile") {
        const i = mem.circle_profiles.findIndex((x) => x.employee_id === row.employee_id);
        if (i >= 0) mem.circle_profiles[i] = structuredClone(row);
        else mem.circle_profiles.push(structuredClone(row));
      } else if (op === "intro_new") {
        if (mem.circle_intros.some((x) => x.id === row.id || (x.from_id === row.from_id && x.to_id === row.to_id))) throw new StoreConflict("conflict: already done");
        mem.circle_intros.push(structuredClone(row));
      } else if (op === "intro_decide") {
        const x = mem.circle_intros.find((r) => r.id === row.id);
        if (!x || x.status !== expected) throw new StoreConflict("conflict: this intro was already answered");
        Object.assign(x, { status: row.status, decided_on: row.decided_on });
      } else if (op === "post") {
        if (mem.circle_posts.some((x) => x.id === row.id)) throw new StoreConflict("conflict: already done");
        mem.circle_posts.push(structuredClone(row));
      } else if (op === "report") {
        if (mem.circle_reports.some((x) => x.post_id === row.post_id && x.reporter_id === row.reporter_id)) throw new StoreConflict("conflict: already done");
        const p = mem.circle_posts.find((x) => x.id === row.post_id);
        if (!p) throw new Error("circle post not found");
        mem.circle_reports.push({ post_id: row.post_id, reporter_id: row.reporter_id, created_on: row.created_on });
        p.reports = Number(p.reports ?? 0) + 1;
        if (p.status === "visible") Object.assign(p, { status: "hidden", hidden_reason: row.hidden_reason });
        p.board_queue = [...((p.board_queue as string[]) ?? []), row.board_line as string];
      } else if (op === "moderate") {
        const p = mem.circle_posts.find((x) => x.id === row.id);
        if (!p || p.status !== expected) throw new StoreConflict("conflict: this post was just changed");
        Object.assign(p, { status: row.status, hidden_by: row.hidden_by, hidden_reason: row.hidden_reason });
      }
      appendEvents([event]);
    },
  };

  function expectNudge(id: string): Row {
    const n = mem.nudges.find((x) => x.id === id);
    if (!n) throw new Error(`proposal not found: ${id}`);
    if (n.status !== "proposed") throw new StoreConflict(`conflict: proposal ${id} is ${String(n.status)}, expected proposed`);
    return n;
  }
  function expectMeeting(id: string, expected: MeetingExpect): Row {
    const m = mem.meetings.find((r) => r.id === id);
    if (!m) throw new Error(`meeting not found: ${id}`);
    if (m.date !== expected.date || m.start_time !== expected.start || m.end_time !== expected.end || (expected.status !== undefined && m.status !== expected.status)) throw new StoreConflict(`conflict: meeting ${id} changed since it was read`);
    return m;
  }
  /** Same check as decide_reschedule (migration 022): moving `m` to the patch's time must not double-book anyone. */
  function expectSlotFree(m: Row, patch: Row) {
    if (typeof patch.date !== "string") return;
    const mins = (t: unknown) => Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3, 5));
    const people = m.attendee_ids as string[];
    const clash = mem.meetings.find(
      (o) => o.id !== m.id && (o.status === "scheduled" || o.status === "postponed") && String(o.date).slice(0, 10) === patch.date && mins(o.start_time) < mins(patch.end_time) && mins(patch.start_time) < mins(o.end_time) && (o.attendee_ids as string[]).some((p) => people.includes(p)),
    );
    if (clash) throw new StoreConflict(`conflict: slot no longer free (${String(clash.id)})`);
  }
  function expectTask(id: string, expected: string): Row {
    const task = mem.tasks.find((t) => t.id === id);
    if (!task) throw new Error(`task not found: ${id}`);
    if (task.status !== expected) throw new StoreConflict(`conflict: task ${id} is ${String(task.status)}, expected ${expected}`);
    return task;
  }
  /** Same NOT NULL rules as the events table, checked before anything is written. */
  function checkEvent(e: EventRow) {
    for (const k of ["actor", "action", "entity", "entity_id"] as const) if (typeof e?.[k] !== "string" || !e[k]) throw new Error(`insert events: ${k} is required`);
  }
  function appendEvents(events: EventRow[]) {
    for (const e of events) mem.events.push(structuredClone({ ...e, id: crypto.randomUUID(), at: new Date().toISOString() }) as unknown as Row);
  }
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

/** HR's Autopilot row (migration 024). A database without the table yet reads as "off", so nothing else breaks. */
export async function readSettings(store: Store): Promise<{ autopilot: boolean; updated_by: string | null; updated_at: string | null }[]> {
  return store.all<{ autopilot: boolean; updated_by: string | null; updated_at: string | null }>("app_settings").catch(() => []);
}

/**
 * The snapshot for today — the shared clock, or the date this browser previews with the time slider (its cookie; pass
 * `opts.today` to choose, `null` for the shared clock). A preview is computed here, per request; the clock never moves.
 */
export async function loadSnapshot(store: Store = getStore(), opts: { today?: string | null } = {}): Promise<Snapshot> {
  const wanted = opts.today === undefined ? requestPreview() : Promise.resolve(opts.today);
  const [employees, templates, activities, tasks, feedback, nudges, events, agent_messages, documents, clock, attempts, questions, pulses, pods, exits, policyVersions, prejoin, circlePosts, meetings, settings] = await Promise.all([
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
    store.all<Pulse>("pulses"),
    store.all<PodMember>("pod_members"),
    store.all<ExitRecord>("exits"),
    store.all<PolicyVersion>("policy_versions"),
    store.all<PrejoinDoc>("prejoin_documents"),
    store.all<{ created_on: string; status: string; reports: number }>("circle_posts"),
    store.all<Meeting>("meetings"),
    readSettings(store),
  ]);
  const clockDay = String(clock[0]?.today ?? "").slice(0, 10);
  const previewDay = await wanted;
  const today = previewDay && previewDay !== clockDay ? previewDay : clockDay;
  // Time travel: hide everything stamped after the simulated date (src/lib/timeline.ts).
  return asOf({
    today,
    preview: today !== clockDay ? { clock: clockDay } : null,
    mode: store.mode,
    // auth_user_id (real login) stays on the server.
    employees: employees.map((e) => {
      const { auth_user_id, ...rest } = e;
      void auth_user_id;
      return rest;
    }),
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
    pulses: pulses.map((p) => ({ ...p, week_start: String(p.week_start).slice(0, 10), created_at: String(p.created_at).slice(0, 10) })),
    // Anonymous questions: only HR's public answers reach the snapshot (everything else stays on the server).
    faq: publicFaq(questions, today),
    // Pods: active members only. Opting out is private, so opted-out rows (and the flag) never leave the server.
    pods: pods.filter((m) => !m.opted_out).map(({ id, employee_id, pod_id }) => ({ id, employee_id, pod_id })),
    // Exits: reason category only — the free-text note stays on the server (HR reads it through /api/exits).
    exits: exits.map((x) => ({ ...x, note: undefined })),
    policy_versions: policyVersions.map((v) => ({ ...v, published_on: String(v.published_on).slice(0, 10) })),
    circle_screens: circlePosts.map((p) => ({ on: String(p.created_on).slice(0, 10), flagged: p.status !== "visible" || Number(p.reports) > 0 })),
    meetings: meetings.map(normaliseMeeting),
    autopilot: { on: settings[0]?.autopilot === true, updated_by: settings[0]?.updated_by ?? null, updated_at: settings[0]?.updated_at ?? null },
    prejoin_docs: prejoin.map((d) => ({ ...d, submitted_on: d.submitted_on ? String(d.submitted_on).slice(0, 10) : null, checked_on: d.checked_on ? String(d.checked_on).slice(0, 10) : null })),
  });
}
