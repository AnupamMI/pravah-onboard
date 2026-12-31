"use client";
// HR · Feedback tab: survey insights, anonymous questions, content gaps, Joiner Circle moderation.
import { MessageSquareText } from "lucide-react";
import { HrAnonQuestions } from "../AnonQuestions";
import { CheckpointInsights } from "../Checkins";
import { CircleModeration } from "../Circle";
import { CohortThemes } from "../CohortQuestions";
import { ContentGaps } from "../HrInsights";
import { FeedbackList } from "../shared";
import { Section } from "../ui";
import type { Snapshot } from "@/lib/types";
import type { JoinerSummary } from "@/lib/views";
import type { HrTabProps } from "./types";

export default function FeedbackTab({ snap, me, all }: HrTabProps) {
  return (
    <>
      <Section title="Feedback & survey insights" subtitle="What joiners, managers and buddies are saying" icon={MessageSquareText} info="feedback_insights">
        <SurveyInsights snap={snap} all={all} />
      </Section>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <HrAnonQuestions snap={snap} me={me} />
      </div>
      <ContentGaps snap={snap} me={me} />
      <CircleModeration snap={snap} me={me} />
      <CohortThemes snap={snap} me={me} />
    </>
  );
}

function SurveyInsights({ snap, all }: { snap: Snapshot; all: JoinerSummary[] }) {
  const ids = all.map((j) => j.joiner.id);
  const low = snap.feedback.filter((f) => ids.includes(f.employee_id) && f.rating !== null && f.rating <= 2);
  return (
    <div className="space-y-5">
      <CheckpointInsights snap={snap} joiners={all.map((j) => j.joiner)} />
      {low.length > 0 && (
        <div className="rounded-[10px] border-2 border-edge bg-bad-soft p-4">
          <div className="label">
            {low.length} low rating{low.length > 1 ? "s" : ""} (2/5 or below)
          </div>
          {low.map((f) => (
            <p key={f.id} className="mt-1.5">
              <b className="font-semibold">{snap.employees.find((e) => e.id === f.employee_id)?.name}:</b> “{f.text}”
            </p>
          ))}
        </div>
      )}
      <FeedbackList snap={snap} ids={ids} limit={3} />
    </div>
  );
}

