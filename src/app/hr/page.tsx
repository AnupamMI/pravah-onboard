import { Suspense } from "react";
import { StatePrefetch } from "@/components/StatePrefetch";
import { HrDashboard } from "@/components/HrDashboard";

export const metadata = { title: "HR" };

export default function Page() {
  return (
    <>
      <StatePrefetch />
      <Suspense>
        <HrDashboard />
      </Suspense>
    </>
  );
}
