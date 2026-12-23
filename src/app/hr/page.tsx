import { Suspense } from "react";
import { HrDashboard } from "@/components/HrDashboard";

export const metadata = { title: "HR" };

export default function Page() {
  return (
    <Suspense>
      <HrDashboard />
    </Suspense>
  );
}
