import { Suspense } from "react";
import { JoinerDashboard } from "@/components/JoinerDashboard";

export const metadata = { title: "New Joiner" };

export default function Page() {
  return (
    <Suspense>
      <JoinerDashboard />
    </Suspense>
  );
}
