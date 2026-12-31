"use client";
// HR › AI Control Room: the Autopilot switch. On: the agents approve low-risk proposals themselves (rules in
// src/lib/autopilot.ts) through the same approval code as a person; everything else waits. Off by default, and the
// nightly reset turns it off. Only HR sees this page; the server checks HR again (POST /api/autopilot).
import { Bot } from "lucide-react";
import { useState } from "react";
import { AUTOPILOT_COVERS, AUTOPILOT_NEVER } from "@/lib/autopilot";
import { useData } from "@/lib/client/data";
import type { Employee, Snapshot } from "@/lib/types";

export function AutopilotCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const on = snap.autopilot?.on === true;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const by = snap.autopilot?.updated_by ? snap.employees.find((e) => e.id === snap.autopilot?.updated_by)?.name : null;
  const previewing = !!snap.preview;
  const flip = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/autopilot", { actorId: me.id, on: !on });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card" id="autopilot" aria-label="Autopilot" data-section>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-edge bg-surface" aria-hidden>
          <Bot className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-[17px] font-bold" id="autopilot-label">
            Autopilot: low-risk actions
          </h2>
          <p className="mt-1 text-[14px] leading-5 text-fg-2" id="autopilot-help">
            <b className="font-semibold text-fg">On:</b> the agents approve {AUTOPILOT_COVERS.charAt(0).toLowerCase() + AUTOPILOT_COVERS.slice(1)} {AUTOPILOT_NEVER} Demo — not really sent.
          </p>
          <p className="meta mt-1">
            {on ? "On" : "Off"}
            {by ? ` · changed by ${by}` : " · off by default; the nightly reset turns it off"}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="autopilot-label"
          aria-describedby="autopilot-help"
          disabled={busy || previewing}
          title={previewing ? "Go back to today to change it (preview is read-only)" : undefined}
          onClick={() => void flip()}
          className={`relative inline-flex h-9 w-[72px] shrink-0 items-center rounded-full border-2 border-edge transition-colors disabled:opacity-60 ${on ? "bg-accent" : "bg-surface"}`}
          style={{ boxShadow: "3px 3px 0 var(--shadow-ink)" }}
        >
          <span className={`absolute top-1/2 h-6 w-6 -translate-y-1/2 rounded-full border-2 border-edge bg-raised transition-[left] ${on ? "left-[38px]" : "left-[4px]"}`} aria-hidden />
          <span className="sr-only">{on ? "On" : "Off"}</span>
        </button>
      </div>
      {err && (
        <p className="mt-2 text-[14px] font-semibold text-bad" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}
