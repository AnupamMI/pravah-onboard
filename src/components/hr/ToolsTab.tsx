"use client";
// HR · Tools tab: demo controls, the HRMS integration and the business overview.
import { Clock } from "lucide-react";
import { TimeSlider } from "../TimeSlider";
import { BusinessOverview } from "../BusinessOverview";
import { Integrations } from "../Integrations";
import { Section } from "../ui";
import type { HrTabProps } from "./types";

export default function ToolsTab({ snap, me }: HrTabProps) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-8">
      <Section title="Time slider" subtitle="Preview another date in your browser and watch every number recompute" icon={Clock} info="time_slider">
        <TimeSlider snap={snap} me={me} />
      </Section>
      <Integrations snap={snap} me={me} />
      <BusinessOverview snap={snap} me={me} />
    </div>
  );
}
