import { Suspense } from "react";
import { BackToDashboard } from "./BackToDashboard";

/** "Not allowed — HR only" (served with HTTP 403 by src/proxy.ts). */
export function NotAllowed() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-16">
      <div className="card space-y-4">
        <div className="label">403 · Not allowed</div>
        <h1 className="font-display text-2xl font-bold">Not allowed — HR only</h1>
        <p className="text-fg-2">The AI audit lists every AI call across the platform, so only the People team can open it. Your own dashboard has everything about your onboarding.</p>
        <Suspense>
          <BackToDashboard />
        </Suspense>
      </div>
    </main>
  );
}
