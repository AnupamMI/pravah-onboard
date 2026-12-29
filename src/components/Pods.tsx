"use client";
// Onboarding pods: the joiner's "Your pod" card and HR's pod-level view. Cooperative only — no ranking, no
// per-person progress, no prescribed social activities.
import { CheckCircle2, Mail, PartyPopper, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { celebrationText, podOf, podsOf, podSummaries, recentCelebration, SOLO_POD_TEXT } from "@/lib/pods";
import type { Employee, Snapshot } from "@/lib/types";
import { Avatar, Empty, Section } from "./ui";

const first = (n: string) => n.split(" ")[0];

export function PodCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const pods = podsOf(snap.pods ?? [], snap.employees);
  const pod = podOf(pods, me.id);
  const [status, setStatus] = useState<{ inPod: boolean; optedOut: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Opting out is private: the snapshot never says who opted out, so ask the server about me only.
  useEffect(() => {
    if (pod) return;
    let live = true;
    fetch(`/api/pods?as=${encodeURIComponent(me.id)}`)
      .then((r) => r.json())
      .then((s) => live && setStatus(s))
      .catch(() => live && setStatus(null));
    return () => {
      live = false;
    };
  }, [pod, me.id]);
  const toggle = async (optOut: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/pods", { action: optOut ? "opt_out" : "opt_in", actorId: me.id });
      setStatus({ inPod: true, optedOut: optOut });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cohort = snap.tasks.find((t) => t.employee_id === me.id && t.id.endsWith("__cohort_ceo"));
  const party = pod ? recentCelebration(snap.events, pod.id, snap.today) : null;
  const others = pod?.members.filter((m) => m.id !== me.id) ?? [];

  return (
    <Section title="Your pod" subtitle="Joiners who started the same week — learn together" icon={Users} info="pods">
      {!pod ? (
        status?.optedOut ? (
          <div className="space-y-3">
            <p className="text-fg-2">You&apos;ve opted out of your pod. Nobody was told — you can rejoin any time.</p>
            <button type="button" className="btn" disabled={busy} onClick={() => toggle(false)}>
              Rejoin my pod
            </button>
          </div>
        ) : (
          <Empty title="No pod yet">HR groups joiners by the week they start. Your pod will appear here.</Empty>
        )
      ) : (
        <div className="space-y-4">
          {party && (
            <div className="panel flex items-center gap-3 border-2 border-edge bg-ok-soft px-4 py-3" role="status">
              <PartyPopper className="h-5 w-5 shrink-0" aria-hidden />
              <span>
                <span className="font-semibold">{celebrationText(party.phase)}!</span> <span className="meta">{formatDate(party.on)} — a shared milestone, reached as a group.</span>
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-semibold">{pod.name}</span>
            <span className="meta">{pod.members.length} {pod.members.length === 1 ? "person" : "people"}</span>
          </div>
          {others.length === 0 ? (
            <p className="meta">{SOLO_POD_TEXT}</p>
          ) : (
            <ul className="space-y-3">
              {others.map((m) => (
                <li key={m.id} className="flex items-start gap-3">
                  <Avatar person={m} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{m.name}</span>
                    <span className="meta block">
                      {m.designation} · {m.department}
                    </span>
                    {/* Made-up address (…@acevector.example): shown as text, not a mail link that would go nowhere. */}
                    <span className="inline-flex flex-wrap items-center gap-1 text-[14px]">
                      <Mail className="h-4 w-4" aria-hidden /> <span className="font-semibold">{m.email}</span> <span className="meta text-[12px]">· demo address, no real inbox</span>
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {cohort && others.length > 0 && (
            <p className="meta">
              <b className="font-semibold text-fg">{cohort.title}</b>: you attend with your pod ({others.map((m) => first(m.name)).join(", ")}) — {formatDate(cohort.start_date)}–{formatDate(cohort.due_date)}.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t-[1.5px] border-line pt-3">
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => toggle(true)}>
              Opt out of my pod
            </button>
            <span className="meta">Private — nobody is told. Pods share milestones; there are no rankings.</span>
            {err && <span className="text-[14px] font-medium text-bad" role="alert">{err}</span>}
          </div>
        </div>
      )}
    </Section>
  );
}

/** HR: pods at pod level only — who is in which pod, and which phases each pod completed together. */
export function HrPods({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const pods = podsOf(snap.pods ?? [], snap.employees);
  const rows = podSummaries(pods, snap.events);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const move = async (employeeId: string, podId: string) => {
    setBusy(employeeId);
    setErr(null);
    try {
      await post("/api/pods", { action: "reassign", actorId: me.id, employeeId, podId });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section title="Onboarding pods" subtitle="Grouped by joining week, mixed departments — pod-level progress only" icon={Users} info="pods">
      {rows.length === 0 ? (
        <Empty title="No pods yet">Pods form automatically when joiners are added.</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <li key={p.id} className="rounded-[12px] border-[1.5px] border-line p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">{p.name}</span>
                <span className="flex flex-wrap gap-1.5">
                  {p.phases.map((ph) => (
                    <span key={ph.phase} className={`chip ${ph.together ? "bg-ok-soft" : ""}`} title={ph.together ? `Completed together on ${formatDate(ph.on!)}` : "Not yet completed by every member"}>
                      {ph.together && <CheckCircle2 className="h-4 w-4" aria-hidden />} {ph.label}
                    </span>
                  ))}
                </span>
              </div>
              {p.size === 1 && <p className="meta mt-1">No other joiners started the same week.</p>}
              <ul className="mt-2 space-y-1.5">
                {p.members.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-[14px] leading-5">
                    <span>
                      <span className="font-semibold">{m.name}</span> <span className="meta">· {m.designation} · {m.department}</span>
                    </span>
                    <label className="flex items-center gap-1.5">
                      <span className="sr-only">Move {m.name} to</span>
                      <select className="select py-1 text-[14px]" value={p.id} disabled={busy === m.id} onChange={(e) => move(m.id, e.target.value)} aria-label={`Move ${m.name} to another pod`}>
                        {rows.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.id === p.id ? `In ${o.name}` : `Move to ${o.name}`}
                          </option>
                        ))}
                        <option value="new">Move to a new pod</option>
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mt-2 text-[14px] font-medium text-bad" role="alert">{err}</p>}
      <p className="meta mt-3">Opt-outs are private and not shown. A pod lunch is proposed when a pod completes Days 1–30 together (a demo booking that needs approval).</p>
    </Section>
  );
}
