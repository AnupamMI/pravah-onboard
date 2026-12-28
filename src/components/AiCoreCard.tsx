"use client";
// HR overview › the AI core, small: a static drawing of the core (SVG — no three.js on /hr), one line of real numbers
// and the two things HR does with it. Numbers: the same model as the Control Room (src/lib/controlRoom.ts) from the
// snapshot, plus today's AI-call count from the AI log (/api/ai-audit?summary=1).
import { ArrowRight, Loader2, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { buildControlRoom } from "@/lib/controlRoom";
import type { Employee, Snapshot } from "@/lib/types";
import { ago, useRunAgents } from "./Agents";
import { CoreStatic } from "./controlRoom/CoreStatic";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Today's AI calls, live app vs setup scripts (null while loading or if the log can't be read). Re-read when
 *  something new happens. */
function useCallsToday(me: Employee, version: string | undefined): { live: number; setup: number } | null {
  const [calls, setCalls] = useState<{ live: number; setup: number } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/ai-audit?actorId=${encodeURIComponent(me.id)}&summary=1`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const s = j?.result?.summary;
        if (live) setCalls(typeof s?.calls === "number" ? { live: s.calls, setup: s.setupCalls ?? 0 } : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [me.id, version]);
  return calls;
}

/** "3 live AI calls today · 241 setup" — setup scripts (scenario:warm) never read as app traffic. */
export function liveCallsText(live: number, setup: number): string {
  return `${live} live AI call${live === 1 ? "" : "s"} today${setup ? ` · ${setup} setup` : ""}`;
}

export function AiCoreCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const now = useNow(30_000);
  const room = useMemo(() => buildControlRoom(snap, me, [], now), [snap, me, now]);
  const calls = useCallsToday(me, snap.events[0]?.id);
  const { run, busy, err } = useRunAgents(me);
  const running = busy || room.run?.running === true;
  const urgent = room.waiting.urgent;
  const state = running ? "working" : urgent > 0 ? "attention" : "idle";
  const callsText = calls === null ? "… live AI calls today" : liveCallsText(calls.live, calls.setup);

  return (
    <section aria-labelledby="ai-core-card-title" className="card flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="cr-panel grid h-16 w-16 shrink-0 place-items-center rounded-[12px] border-2 border-edge p-1" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }}>
          <CoreStatic state={state} />
        </div>
        <div className="min-w-0">
          <h2 id="ai-core-card-title" className="font-display text-lg leading-6 font-bold">
            AI core
          </h2>
          <p className="text-[15px] leading-[22px] text-fg-2" aria-live="polite">
            {running ? (
              <span className="font-semibold text-fg">Agents running now</span>
            ) : !room.run ? (
              <span>No runs yet — press Run agents now</span>
            ) : (
              <>
                <span className={urgent ? "font-semibold text-bad" : ""}>{urgent ? `${urgent} urgent waiting` : "Nothing urgent"}</span>
                <span aria-hidden> · </span>
                <span>last run {ago(room.run.at, now)}</span>
              </>
            )}
            <span aria-hidden> · </span>
            <span className="tabular-nums">{callsText}</span>
          </p>
          {err && (
            <p className="text-[14px] text-bad" role="alert">
              Couldn&apos;t run the agents: {err}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Link href={`/hr/ai?as=${me.id}`} className="btn btn-sm">
          Open AI Control Room <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <button type="button" className="btn-primary btn-sm" onClick={() => run("manual")} disabled={running}>
          {running ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          {running ? "Working…" : "Run agents now"}
        </button>
      </div>
    </section>
  );
}
