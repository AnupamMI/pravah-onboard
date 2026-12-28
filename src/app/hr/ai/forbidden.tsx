import { Suspense } from "react";
import { BackToDashboard } from "@/components/BackToDashboard";

// 403 for /hr/ai: the AI audit is for HR.
export default function Forbidden() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-16">
      <div className="card space-y-4">
        <div className="label">403 · HR only</div>
        <h1 className="font-display text-2xl font-bold">The AI audit is for HR</h1>
        <p className="text-fg-2">It lists every AI call across the platform, so only the People team can open it. Your own dashboard has everything about your onboarding.</p>
        <Suspense>
          <BackToDashboard />
        </Suspense>
      </div>
    </main>
  );
}
