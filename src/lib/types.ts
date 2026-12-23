// Domain types. These mirror supabase/schema.sql one-to-one (snake_case kept on purpose, so a row from
// Postgres and an object from the in-memory store are the same shape).

export type Role = "joiner" | "manager" | "buddy" | "hr";
export type OwnerRole = "joiner" | "manager" | "buddy" | "hr" | "it";
export type Phase = "pre" | "onboarding" | "post";
export type TaskStatus = "not_started" | "in_progress" | "completed";
export type FeedbackKind = "manager_note" | "buddy_note" | "day30_survey" | "day90_survey";
export type NudgeKind = "reminder" | "escalation" | "plan_change";
export type NudgeStatus = "proposed" | "approved" | "dismissed" | "sent";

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
}

export interface JourneyTemplate {
  id: string;
  name: string;
  /** e.g. { department: "Technology" } or { department: "HR", designation: "..." }; {} = default. */
  match_rules: { department?: string; designation?: string };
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
  origin: "template" | "agent_plan_change";
}

export interface Feedback {
  id: string;
  employee_id: string;
  author_id: string;
  kind: FeedbackKind;
  rating: number | null;
  text: string;
  created_at: string;
}

export interface Nudge {
  id: string;
  employee_id: string;
  task_id: string | null;
  agent: string;
  kind: NudgeKind;
  recipient_role: OwnerRole;
  reason: string; // idempotency key part
  draft_text: string;
  signals: Record<string, unknown>;
  proposed_changes: unknown[] | null;
  status: NudgeStatus;
  decided_by: string | null;
  created_at: string;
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
}

export interface DocumentRow {
  id: string;
  title: string;
  kind: "policy" | "learning" | "joining_doc";
  department: string | null;
  owner: string; // who to ask when the doc doesn't answer
  body: string;
}

/** Everything the dashboards need, in one payload. Small enough for a demo org. */
export interface Snapshot {
  today: string;
  mode: "supabase" | "memory";
  employees: Employee[];
  templates: JourneyTemplate[];
  activities: TemplateActivity[];
  tasks: Task[];
  feedback: Feedback[];
  nudges: Nudge[];
  events: AppEvent[];
  agent_messages: AgentMessage[];
  documents: DocumentRow[];
}
