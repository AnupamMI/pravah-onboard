"use client";
// HR overview › the AI core, small: a static drawing of the core (SVG — no three.js on /hr), one plain line
// ("AI ready · last check 2 h ago · 7 urgent waiting") and the two things HR does with it. Run and queue facts: the
// same model as the Control Room (src/lib/controlRoom.ts); "AI ready": the assistant's status check (no AI call).
// AI usage numbers stay in the AI Control Room.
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

/** Is the AI on? From the assistant's status check (no AI call, no quota). null while loading or unreadable. */
function useAiReady(): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/assistant", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && setReady(typeof j?.available === "boolean" ? j.available : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return ready;
}

/** The card's one line, in plain words: "AI ready · last check 2 h ago · 7 urgent waiting". Usage numbers live in the
 *  AI Control Room. */
export function aiCoreLine(o: { ai: boolean | null; running: boolean; lastCheck: string | null; urgent: number }): string[] {
  const ai = o.ai === null ? "Checking the AI…" : o.ai ? "AI ready" : "AI off — standard wording is used";
  if (o.running) return [ai, "checking now"];
  if (!o.lastCheck) return [ai, "no check yet — press Run agents now"];
  return [ai, `last check ${o.lastCheck}`, o.urgent ? `${o.urgent} urgent waiting` : "nothing urgent"];
}

export function AiCoreCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const now = useNow(30_000);
  const room = useMemo(() => buildControlRoom(snap, me, [], now), [snap, me, now]);
  const ai = useAiReady();
  const { run, busy, err } = useRunAgents(me);
  const running = busy || room.run?.running === true;
  const urgent = room.waiting.urgent;
  const state = running ? "working" : urgent > 0 ? "attention" : "idle";
  const parts = aiCoreLine({ ai, running, lastCheck: room.run ? ago(room.run.at, now) : null, urgent });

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
          {/* Room for the longest line on a phone, so the line arriving doesn't push the card down. */}
          <p className="min-h-[66px] text-[15px] leading-[22px] text-fg-2 sm:min-h-[22px]" aria-live="polite">
            {/* Shown once the AI status is known: text appearing in reserved space doesn't move anything. */}
            {ai !== null && parts.map((t, i) => (
              <span key={t}>
                {i > 0 && <span aria-hidden> · </span>}
                <span className={running && i === 1 ? "font-semibold text-fg" : urgent > 0 && i === 2 ? "font-semibold text-bad" : ""}>{t}</span>
              </span>
            ))}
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
