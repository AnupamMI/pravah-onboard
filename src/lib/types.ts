// Domain types. These mirror supabase/schema.sql one-to-one (snake_case kept on purpose, so a row from
// Postgres and an object from the in-memory store are the same shape).

export type Role = "joiner" | "manager" | "buddy" | "hr";
export type OwnerRole = "joiner" | "manager" | "buddy" | "hr" | "it";
export type Phase = "pre" | "onboarding" | "post";
/** not_needed: closed by an exit ("Not needed — not joining" / "Not needed — leaving"); kept read-only, never overdue,
 *  never counted in progress. The status before is kept in `exit_prev`, so a withdrawal restores it exactly. */
export type TaskStatus = "not_started" | "in_progress" | "awaiting_verification" | "completed" | "not_needed";
/** How a completion is evidenced (template_activities.verify, copied onto each task). See src/lib/verification.ts. */
export type VerifyKind = "none" | "quiz" | "quiz_ack" | "confirm" | "hr_verify" | "joiner_confirm";
export type FeedbackKind =
  | "manager_note" | "buddy_note" | "day30_survey" | "day90_survey"
  // Round 3: expectation check (joiner, pre-joining), the manager's success measures, Week-1 check-in, Day-60 survey.
  | "expectations" | "success_measures" | "week1_checkin" | "day60_survey";
/** Structured answers of a check-in or survey (question key → answer). Text answers are data, never instructions. */
export type Answers = Record<string, string | number | null>;
/** exit_action: an exit follow-up that changes data on approval (release a pod seat). learning: an Analyst suggestion
 *  "for future joiners" from anonymous exit surveys — addressed to HR, about no one in particular. */
export type NudgeKind = "reminder" | "escalation" | "plan_change" | "exit_action" | "learning" | "reschedule";
type NudgeStatus = "proposed" | "approved" | "dismissed" | "sent";

export interface Employee {
  id: string;
  name: string;
  department: string;
  designation: string;
  manager_id: string | null;
  buddy_id: string | null;
  joining_date: string | null; // YYYY-MM-DD, joiners only
  role: Role;
  email: string; // fictional
  /** Added through the HR "Add new joiner" form (can be removed again between rehearsals). */
  demo_added?: boolean;
  /** Real login (DEMO_MODE=false): the Supabase Auth user this person signs in as. Never sent to browsers. */
  auth_user_id?: string | null;
}

export interface MatchRule {
  department?: string;
  /** Exact designation (case-insensitive). */
  designation?: string;
  /** Designation contains this text (case-insensitive), e.g. "Product Manager". */
  designation_contains?: string;
}
export type MatchRules = MatchRule & { any?: MatchRule[] };

export interface JourneyTemplate {
  id: string;
  name: string;
  /** e.g. { department: "Technology" }; { any: [...] } = matches if ANY alternative matches; {} = default. */
  match_rules: MatchRules;
  is_default: boolean;
}

export interface Resource {
  title: string;
  doc_id?: string; // links into `documents`
  url?: string;
}

export interface TemplateActivity {
  id: string;
  template_id: string;
  seq: number;
  phase: Phase;
  title: string;
  what_to_expect: string;
  owner_role: OwnerRole;
  start_day: number; // Day 0 = joining date
  end_day: number;
  resources: Resource[];
  mandatory: boolean;
  tags: string[]; // compliance, posh, pii, milestone, survey, and outcome tags: business | people | role | impact
  /** Evidence needed to complete it: none | quiz | quiz_ack | confirm (counterpart = owner) | hr_verify. */
  verify: VerifyKind;
}

export interface Task {
  id: string;
  employee_id: string;
  activity_id: string | null;
  // Snapshot of the activity at generation time, so agent-added tasks need no template row.
  title: string;
  phase: Phase;
  owner_role: OwnerRole;
  owner_id: string | null; // null when owner_role = it (IT helpdesk queue)
  mandatory: boolean;
  tags: string[];
  start_date: string;
  due_date: string;
  status: TaskStatus;
  completed_at: string | null;
  updated_by: string | null;
  origin: "template" | "agent_plan_change" | "exit" | "policy_ack";
  /** Why the Journey agent added or moved this task (set when an approved plan change is applied). */
  adapted_note?: string | null;
  /** Simulated date the plan change was applied, and the dates before it (time travel restores them). */
  adapted_on?: string | null;
  adapted_prev?: { start_date: string; due_date: string } | null;
  /** Evidence rule, copied from the activity. */
  verify: VerifyKind;
  /** Who or what verified the completion: "quiz" | "seed" | "survey" | an employee id. null on a completed task = self-reported. */
  verified_by: string | null;
  verified_at: string | null;
  /** Linked documents the joiner has opened (quiz tasks unlock once all are opened), first open, seconds spent reading. */
  opened_docs: string[];
  opened_at: string | null;
  time_spent_s: number;
  /** Reading gate, per linked document: seconds spent reading and whether the joiner scrolled to the end. */
  read_progress?: Record<string, { s: number; end: boolean }> | null;
  /** After a knowledge check is passed: 3 questions the manager can ask in the next 1:1, and who ticked "Discussed". */
  talk_prompts?: string[] | null;
  talk_source?: "llm" | "template" | null;
  discussed_by?: string | null;
  discussed_at?: string | null;
  /** Exit flow (src/lib/exits.ts): why the task was closed, the simulated day, and the status before (for undo). */
  closed_reason?: ExitKind | null;
  closed_on?: string | null;
  exit_prev?: { status: TaskStatus; updated_by?: string | null } | null;
}

export type ExitKind = "not_joining" | "leaving";
export type ExitReason = "offer_elsewhere" | "personal" | "relocation" | "compensation" | "other";
/** A joiner who won't join, or is leaving during the first 90 days. One row per joiner (id = employee id).
 *  The free-text note stays on the server: dashboards get the reason category only. */
export interface ExitRecord {
  id: string;
  employee_id: string;
  kind: ExitKind;
  reason: ExitReason;
  note?: string | null;
  /** Leaving only: the last working day. After it the joiner is "Left" (derived, so time travel works). */
  last_day: string | null;
  raised_by: string;
  raised_on: string;
  status: "active" | "withdrawn";
  withdrawn_by?: string | null;
  withdrawn_on?: string | null;
  /** The department at the time (kept for the early-exits panel). */
  department: string;
}

export interface Feedback {
  id: string;
  employee_id: string;
  author_id: string;
  kind: FeedbackKind;
  rating: number | null;
  text: string;
  /** Structured answers (expectations, Day-30 expectation questions, Week-1 and Day-60 check-ins). */
  answers?: Answers | null;
  created_at: string;
}

export interface NudgeSignal {
  label: string;
  /** Size of the signal: days late, points, count… */
  value: number;
  unit: string;
}

export type PlanChange =
  | { op: "add"; task: Pick<Task, "id" | "title" | "phase" | "owner_role" | "owner_id" | "mandatory" | "tags" | "start_date" | "due_date">; why: string }
  | { op: "reschedule"; task_id: string; title: string; from: { start_date: string; due_date: string }; to: { start_date: string; due_date: string }; why: string }
  /** A meeting moves (Follow-up agent, kind "reschedule"); `notify` = everyone who gets a notice. */
  | { op: "meeting"; meeting_id: string; title: string; from: MeetingSlot; to: MeetingSlot; why: string; notify: string[]; /** Who asked for it (null: a missed meeting) — they can't approve it themselves. */ requested_by?: string | null };

/** A meeting's time: the day and India wall-clock times (IST). */
export interface MeetingSlot {
  date: string; // YYYY-MM-DD
  start: string; // HH:MM
  end: string; // HH:MM
}

export type MeetingKind = "hr_session" | "manager_1on1" | "buddy_lunch" | "buddy_coffee" | "team_intro" | "check_in_30" | "check_in_60" | "check_in_90" | "cohort" | "shadowing";
export type MeetingStatus = "scheduled" | "postponed" | "cancelled" | "done";

/** A first-90-day meeting (fictional places and links). Times are India time (IST). */
export interface Meeting {
  id: string;
  title: string;
  kind: MeetingKind;
  joiner_id: string;
  attendee_ids: string[];
  date: string;
  start_time: string;
  end_time: string;
  location: string;
  /** Fictional video-room name for video calls (text, never a URL).*/
  link: string | null;
  status: MeetingStatus;
  /** The plan task that depends on this meeting, if any. */
  task_id: string | null;
  /** The time before the last approved reschedule (and the simulated day it was approved). */
  prev_slot: MeetingSlot | null;
  reschedule_reason: string | null;
  rescheduled_on: string | null;
  /** A postpone request waiting for the Follow-up agent's proposal and a person's approval. */
  request: { slot: MeetingSlot; reason: string; by: string; on: string } | null;
  done_on: string | null;
  /** Simulated day the meeting was created (null = always existed in the demo). */
  created_on: string | null;
};

export interface Nudge {
  id: string;
  employee_id: string;
  task_id: string | null;
  agent: string;
  kind: NudgeKind;
  recipient_role: OwnerRole;
  recipient_id: string | null;
  reason: string; // idempotency key part
  summary: string;
  draft_text: string;
  draft_source: "template" | "llm" | "edited";
  signals: { items: NudgeSignal[]; trigger: string };
  proposed_changes: PlanChange[] | null;
  status: NudgeStatus;
  run_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decided_on: string | null;
  dismiss_reason: string | null;
  /** The one-click reason a person gave for saying no (src/lib/learning.ts REJECT_REASONS); null while undecided. */
  reject_reason?: "wrong_recommendation" | "person_unavailable" | "policy_timing" | "already_handled" | "other" | null;
  /** Simulated date the proposal was made (time travel hides later ones). */
  created_on?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentMessage {
  id: string;
  run_id: string;
  from_agent: string;
  to_agent: string;
  content: Record<string, unknown>;
  created_at: string;
}

export interface AppEvent {
  id: string;
  actor: string;
  action: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
  at: string;
  /** Browser tab that caused the write, so other tabs can show a "Live" pulse. */
  source: string | null;
  /** Simulated date of the event (time travel hides later ones). */
  on_date?: string | null;
}

export interface DocumentRow {
  id: string;
  title: string;
  kind: "policy" | "learning" | "joining_doc";
  department: string | null;
  owner: string; // who to ask when the doc doesn't answer
  body: string;
  /** Bumped when the body changes; generated quiz questions are cached per version. */
  version: number;
  /** Only approved documents are used for answers and knowledge checks. */
  approved: boolean;
}

/** One knowledge-check question. The source quote must appear word for word in the cited document. */
export interface QuizQuestion {
  id: string;
  q: string;
  options: string[];
  answer: number; // index into options
  explanation: string; // one line, cites the section
  source: { doc_id: string; section: string; quote: string };
  /** Scenario questions (src/lib/scenarios.ts): the situation, a reason per shown option, the option order shown
   *  (indexes into the bank row), its set, and who approved it. All kept server-side until the attempt is submitted. */
  kind?: "recall" | "scenario";
  situation?: string;
  whys?: string[];
  order?: number[];
  set?: { doc_id: string; set_no: number };
  review?: "person" | "seed";
}

/** A knowledge-check attempt as the dashboards see it (questions and answers stay on the server). */
export interface QuizAttemptSummary {
  id: string;
  task_id: string;
  employee_id: string;
  score: number | null; // null while the attempt is open
  total: number;
  passed: boolean;
  duration_s: number | null;
  source: "llm" | "bank";
  reflection: string | null;
  on_date: string;
  submitted_at: string | null;
  /** Integrity signals — recorded, never used to block or to score. */
  signals?: IntegritySignals | null;
}

export interface IntegritySignals {
  /** Times the page was hidden (tab or window switch) while answering. */
  tab_switches: number;
  /** Paste attempts in the reflection box. */
  pastes: number;
  /** Submitted after the time limit (auto-submit normally prevents this). */
  over_time?: boolean;
}

/** Weekly pulse: one tap a week ("How was your week?", 1–5) and an optional "What blocked you?". */
export interface Pulse {
  id: string;
  employee_id: string;
  /** Monday of the (simulated) week it is about. One pulse per joiner per week. */
  week_start: string;
  score: number; // 1 = very hard … 5 = great
  blocker: string | null;
  /** "This week, did you have someone you could ask for help?" true = Yes, false = Not really, null = skipped. */
  help?: boolean | null;
  /** Simulated day it was given (time travel hides later ones). */
  created_at: string;
}

/** Onboarding pod membership (id = employee id). Opted-out rows never leave the server. */
export interface PodMember {
  id: string;
  employee_id: string;
  pod_id: string;
  opted_out?: boolean;
  assigned_by?: string | null;
}

/** Everything the dashboards need, in one payload. Small enough for a demo org. */
export interface Snapshot {
  today: string;
  /** Set while this browser previews another date with the time slider: the shared (demo) date. Writes are off. */
  preview?: { clock: string } | null;
  /** How the viewer was identified: "demo" (?as=, the person switcher) or "session" (real login, DEMO_MODE=false). */
  auth?: "demo" | "session";
  /** With real login: the signed-in person (the server's choice, never the URL's). */
  viewer?: string | null;
  mode: "supabase" | "memory";
  employees: Employee[];
  templates: JourneyTemplate[];
  activities: TemplateActivity[];
  tasks: Task[];
  feedback: Feedback[];
  nudges: Nudge[];
  /** Activity events, scoped to the viewer by /api/state (src/lib/eventScope.ts). */
  events: AppEvent[];
  /** Newest event id across everyone (no content): a change marker for pages that reload on any write. */
  stamp?: string | null;
  agent_messages: AgentMessage[];
  documents: DocumentRow[];
  quiz_attempts: QuizAttemptSummary[];
  pulses: Pulse[];
  /** Anonymous questions HR answered publicly (never unanswered, AI-answered or hidden ones). */
  faq: FaqItem[];
  /** Active pod memberships only (opt-outs are private and stay on the server). */
  pods: PodMember[];
  /** Active exits as of the simulated date, without the private note. */
  exits: ExitRecord[];
  /** Policies re-published as v2, v3… (v1 is the document as seeded). */
  policy_versions: PolicyVersion[];
  /** Pre-joining documents: status only (no files, no numbers); no row = not submitted. */
  prejoin_docs: PrejoinDoc[];
  /** Joiner Circle screening, as counts only: the day and whether it was flagged — no ids, no text. */
  circle_screens: { on: string; flagged: boolean }[];
  /** First-90-day meetings, as of the simulated date (scoped per role by /api/state). */
  meetings: Meeting[];
  /** HR's Autopilot switch (src/lib/autopilot.ts): readable by everyone, changed only by HR through the server. */
  autopilot?: AutopilotSetting;
}

interface AutopilotSetting {
  on: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

export interface PolicyVersion {
  id: string;
  doc_id: string;
  version: number;
  note: string;
  published_by: string;
  published_on: string;
}

export type PrejoinKind = "id_proof" | "pan" | "address_proof" | "education" | "bank_details";
export type PrejoinStatus = "not_submitted" | "submitted" | "checked";
export interface PrejoinDoc {
  id: string;
  employee_id: string;
  kind: PrejoinKind;
  status: Exclude<PrejoinStatus, "not_submitted">;
  submitted_on: string | null;
  checked_by: string | null;
  checked_on: string | null;
}

import type { FaqItem } from "./anon";
