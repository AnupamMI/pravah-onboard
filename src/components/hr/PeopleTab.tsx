"use client";
// HR · People tab: verification, meetings, adding joiners, templates, exits and letters, arrival, documents, pods.
import { MeetingsSection } from "../Meetings";
import { AddJoiner } from "../AddJoiner";
import { ArrivalPatterns } from "../Arrival";
import { ExitDesk } from "../ExitFlow";
import { ExitLetters } from "../Letters";
import { HrPods } from "../Pods";
import { SkipLevelSection } from "../Briefs";
import { MissingAcks } from "../Policies";
import { PrejoinDocsDesk } from "../Prejoin";
import { JourneyTemplates } from "../Templates";
import { EvidenceOverview, VerifyQueue } from "../Verification";
import type { HrTabProps } from "./types";

export default function PeopleTab({ snap, me, all }: HrTabProps) {
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-6 lg:gap-8 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <VerifyQueue snap={snap} me={me} />
        <EvidenceOverview snap={snap} joiners={all.map((s) => s.joiner)} />
      </div>
      <MeetingsSection snap={snap} me={me} mode="hr" />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
        <AddJoiner snap={snap} me={me} />
        <JourneyTemplates snap={snap} />
      </div>
      <ExitDesk snap={snap} me={me} />
      <ExitLetters snap={snap} me={me} />
      <ArrivalPatterns me={me} />
      <PrejoinDocsDesk snap={snap} me={me} />
      <MissingAcks snap={snap} me={me} />
      <HrPods snap={snap} me={me} />
      <SkipLevelSection snap={snap} me={me} />
    </>
  );
}
