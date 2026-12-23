import { Suspense } from "react";
import { ManagerDashboard } from "@/components/ManagerDashboard";

export const metadata = { title: "Hiring Manager" };

export default function Page() {
  return (
    <Suspense>
      <ManagerDashboard />
    </Suspense>
  );
}
