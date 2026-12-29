import { Suspense } from "react";
import { StatePrefetch } from "@/components/StatePrefetch";
import { ManagerDashboard } from "@/components/ManagerDashboard";

export const metadata = { title: "Hiring Manager" };

export default function Page() {
  return (
    <>
      <StatePrefetch />
      <Suspense>
        <ManagerDashboard />
      </Suspense>
    </>
  );
}
