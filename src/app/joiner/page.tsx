import { Suspense } from "react";
import { StatePrefetch } from "@/components/StatePrefetch";
import { JoinerDashboard } from "@/components/JoinerDashboard";

export const metadata = { title: "New Joiner" };

export default function Page() {
  return (
    <>
      <StatePrefetch />
      <Suspense>
        <JoinerDashboard />
      </Suspense>
    </>
  );
}
