"use client";
// One short toast per agent run while Autopilot is ON: "Autopilot approved 3 low-risk steps · 11 need a person" (real
// counts: src/lib/agents/plain.ts › autopilotRunSummary). Mounted once in AppShell, so it shows whichever section is
// on screen; the approval queue carries the same line with its filters. Autopilot approves right
// after the run is written, so the toast waits for this tab's run to end and for the counts to hold; a run that was already
// there when the page opened never toasts. With Autopilot OFF nothing shows. (Toasts are aria-live polite and don't
// animate with reduced motion: AppShell.) The per-approval toasts are left out for HR and managers (client/data.tsx).
import { useEffect, useMemo, useRef } from "react";
import { autopilotRunSummary } from "@/lib/agents/plain";
import { useData } from "@/lib/client/data";
import { useLocalRunInFlight } from "@/lib/client/runInFlight";
import type { Employee, Snapshot } from "@/lib/types";

/** Autopilot approves AFTER the run is written, so a refresh can land in between (run done, approvals not yet). In
 *  this tab the run's own request ends only after Autopilot is done (the toast waits for it); another tab waits for
 *  the counts to hold through two polling refreshes (every 2 s, src/lib/client/data.tsx) before it toasts. */
const AUTOPILOT_SETTLE_MS = 4500;

export function AutopilotRunToast({ snap, me }: { snap: Snapshot | null; me: Employee | null }) {
  const summary = useMemo(() => (snap && me && (me.role === "hr" || me.role === "manager") ? autopilotRunSummary(snap, me) : null), [snap, me]);
  const running = useLocalRunInFlight();
  useAutopilotRunToast(summary?.runId ?? null, summary?.text ?? null, !!snap && !running);
  return null;
}

function useAutopilotRunToast(runId: string | null, text: string | null, ready: boolean) {
  const { notify } = useData();
  const initial = useRef<string | null | undefined>(undefined);
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (initial.current === undefined) {
      initial.current = runId;
      return;
    }
    if (!runId || !text || runId === initial.current || toasted.current === runId) return;
    const t = window.setTimeout(() => {
      toasted.current = runId;
      notify(text, "approval");
    }, AUTOPILOT_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [runId, text, ready, notify]);
}
