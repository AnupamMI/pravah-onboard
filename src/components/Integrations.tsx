"use client";
// HR · Tools › Integrations: "Connect your HRMS (Keka, Darwinbox, greytHR, BambooHR…)": whether the webhook is
// configured (never the secret), "Simulate new hire" (a sample event built on the server) and the steps taken.
import { CheckCircle2, Plug, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import type { Employee, Snapshot } from "@/lib/types";
import { Section, Skeleton, Tag } from "./ui";

type Step = { step: string; ok: boolean; detail: string };
type Ev = { id: string; platform: string; status: string; steps: Step[]; joiner_id: string | null; simulated: boolean; created_at: string };
type View = { configured: boolean; endpoint: string; header: string; platforms: string[]; events: Ev[] };

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-1.5 text-[14px]" data-hrms-steps>
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-2">
          {s.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="done" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-label="failed" />}
          <span>
            <b className="font-semibold">{s.step}:</b> {s.detail}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Integrations({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post, notify } = useData();
  const [view, setView] = useState<View | null>(null);
  const [last, setLast] = useState<Ev | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    post<View>("/api/integrations/hrms", { actorId: me.id, action: "view" }, { read: true })
      .then((v) => live && setView(v))
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [post, me.id, snap.stamp]);
  const simulate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const ev = await post<Ev>("/api/integrations/hrms", { actorId: me.id, action: "simulate" });
      setLast(ev);
      notify("New hire received from the HRMS (simulated): joiner, plan, pack and meetings created", "plan");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Integrations" subtitle="Connect your HRMS so new hires arrive with a plan" icon={Plug}>
      <p className="font-semibold">Connect your HRMS (Keka, Darwinbox, greytHR, BambooHR…)</p>
      {!view ? (
        err ? <p className="text-bad">{err}</p> : <Skeleton rows={2} className="h-8" />
      ) : (
        <div className="mt-2 space-y-3 text-[14px]">
          <p>
            Your HRMS sends each new hire to <code className="rounded bg-surface px-1">POST {view.endpoint}</code> with the shared secret in <code className="rounded bg-surface px-1">{view.header}</code>.{" "}
            {view.configured ? <Tag tone="ok">Secret configured</Tag> : <Tag tone="warn">Secret not set yet</Tag>}
          </p>
          <p className="text-fg-2">Each new hire goes through the add-joiner path: the plan from the template for their department and role, the AI pre-joining pack and meeting proposals for a person to approve.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void simulate()} data-simulate-hire>
              {busy ? "Simulating…" : "Simulate new hire"}
            </button>
            <span className="meta">A sample event built on the server (works without the secret). The nightly reset removes what it creates.</span>
          </div>
          {err && (
            <p className="text-bad" role="alert">
              {err}
            </p>
          )}
          {(last ?? view.events[0]) && (
            <div className="rounded-[10px] border-2 border-edge bg-raised p-3">
              <p className="mb-2 font-semibold">
                {last ? "What just happened" : "Latest event"} <span className="meta">· {(last ?? view.events[0]).simulated ? "simulated" : (last ?? view.events[0]).platform}</span>
              </p>
              <Steps steps={(last ?? view.events[0]).steps} />
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
