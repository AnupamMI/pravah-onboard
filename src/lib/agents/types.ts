// Shared shapes for the agent team. Agents talk only through these messages (stored in agent_messages).
import type { AgentName, Candidate } from "../agentRules";
import type { Band } from "../health";

export type Trigger = "manual" | "time_slider" | "new_joiner" | "survey" | "plan_change" | "exit" | "exit_survey" | "relocation" | "demo_reset" | "meeting_postponed";
export const TRIGGER_LABEL: Record<Trigger, string> = {
  manual: "Run agents now",
  time_slider: "Time slider",
  new_joiner: "New joiner",
  survey: "Survey submitted",
  plan_change: "Plan change approved",
  exit: "Exit recorded",
  exit_survey: "Exit survey submitted",
  relocation: "Relocation answer saved",
  demo_reset: "Nightly demo reset",
  meeting_postponed: "Meeting postponed",
};

/** One line on the agent board. */
export interface Line {
  from: AgentName;
  to: AgentName | "queue" | "all";
  text: string;
  /** Joiners the line is about — managers only see lines about their own joiners. */
  joiner_ids?: string[];
  /** "hr" = only HR sees it (e.g. survey themes across all joiners). */
  audience?: "hr";
}

export type ProposalState = "new" | "changed" | "unchanged" | "suppressed";

export interface Planned extends Candidate {
  key: string;
  state: ProposalState;
  /** Existing open proposal with the same key, if any. */
  existing_id?: string;
  /** Outcome learning: the strategies chosen for this proposal (src/lib/learning.ts), recorded when it's written. */
  strategy?: import("../learning").Choice[];
}

export interface Theme {
  id: string;
  title: string;
  mentions: number;
  evidence: { joiner: string; source: string; rating: number | null; quote: string }[];
  intervention: string;
}

export interface InsightReport {
  summary: string;
  themes: Theme[];
  interventions: string[];
  source: "llm" | "rules";
  feedback_count: number;
  /** Recurring anonymous questions (grouped by TF-IDF similarity) and possible document gaps. */
  questions?: RecurringQuestionLite[];
}

export interface RecurringQuestionLite {
  sample: string;
  count: number;
  gap: { doc: string | null } | null;
}

export interface BandInfo {
  score: number;
  band: Band;
}
