"use client";
// Weekly pulse: the joiner's one-tap card, and the small trend managers and HR see.
import { HeartHandshake } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { faceOf, HELP_Q, lowPulseStreak, noHelpStreak, pulseDue, pulsesOf, pulseTrend, PULSE, PULSE_FACES, trendLabel } from "@/lib/pulse";
import type { Employee, Snapshot } from "@/lib/types";
import { Tip, TipBody } from "./Tip";

export function PulseCard({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const [score, setScore] = useState<number | null>(null);
  const [blocker, setBlocker] = useState("");
  const [help, setHelp] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const due = pulseDue(snap.pulses, me.id, me.joining_date, snap.today);
  const mine = pulsesOf(snap.pulses, me.id, snap.today);
  const last = mine[mine.length - 1];
  if (!due && !done) {
    if (!last) return null;
    return (
      <div className="panel flex flex-wrap items-center gap-3 px-4 py-3" id="weekly-pulse">
        <HeartHandshake className="h-5 w-5 shrink-0 text-accent-text" aria-hidden />
        <span className="font-semibold">This week&apos;s pulse: {faceOf(last.score).emoji} {faceOf(last.score).label}</span>
        <span className="meta">Thanks — next one from Monday. Your manager and People Partner see it.</span>
      </div>
    );
  }
  const send = async () => {
    if (!score) return;
    setBusy(true);
    setErr(null);
    try {
      await post("/api/pulse", { actorId: me.id, score, blocker: blocker.trim() || null, help });
      setDone(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (done) {
    return (
      <div className="panel flex flex-wrap items-center gap-3 border-2 border-edge bg-ok-soft px-4 py-3" role="status">
        <HeartHandshake className="h-5 w-5 shrink-0" aria-hidden />
        <span className="font-semibold">Thanks — pulse saved.</span>
        <span className="meta">It helps your manager and People Partner spot problems early.</span>
      </div>
    );
  }
  return (
    <section className="card border-accent" id="weekly-pulse" aria-labelledby="pulse-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="pulse-title" className="text-[19px] leading-[26px] font-semibold">
            How was your week?
          </h2>
          <p className="meta mt-0.5">One tap, once a week. Your manager and People Partner see it (it isn&apos;t anonymous — use “Ask HR anonymously” for that).</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-5 gap-2" role="radiogroup" aria-label="How was your week?">
        {PULSE_FACES.map((f) => (
          <button
            key={f.score}
            type="button"
            role="radio"
            aria-checked={score === f.score}
            onClick={() => setScore(f.score)}
            className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-[12px] border-2 px-1 py-2 transition-colors ${score === f.score ? "border-edge bg-accent-soft" : "border-line hover:border-edge hover:bg-raised"}`}
          >
            <span className="text-[26px] leading-none" aria-hidden>
              {f.emoji}
            </span>
            <span className="text-[12px] leading-4 font-semibold sm:text-[14px]">{f.label}</span>
          </button>
        ))}
      </div>
      {score !== null && (
        <div className="mt-4 space-y-3">
          <fieldset>
            <legend className="label mb-1.5">{HELP_Q}</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={HELP_Q}>
              {([[true, "Yes"], [false, "Not really"]] as const).map(([v, l]) => (
                <button key={l} type="button" role="radio" aria-checked={help === v} onClick={() => setHelp(help === v ? null : v)} className={`btn ${help === v ? "bg-accent-soft" : ""}`}>
                  {l}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="label">What blocked you? (optional)</span>
            <textarea className="input mt-1.5 min-h-20" maxLength={PULSE.BLOCKER_MAX} value={blocker} onChange={(e) => setBlocker(e.target.value)} placeholder="e.g. still waiting for VPN access" />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={send} disabled={busy}>
              {busy ? "Saving…" : "Send pulse"}
            </button>
            {err && (
              <span className="text-[14px] font-medium text-bad" role="alert">
                {err}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Tiny pulse trend (last 6 weeks) for manager and HR views: bars 1–5, low weeks in the warning colour. */
export function PulseTrend({ snap, joiner, compact = false }: { snap: Snapshot; joiner: Employee; compact?: boolean }) {
  const trend = pulseTrend(snap.pulses, joiner.id, snap.today);
  const label = trendLabel(trend);
  const low = lowPulseStreak(snap.pulses, joiner.id, snap.today);
  const noHelp = noHelpStreak(snap.pulses, joiner.id, snap.today);
  const blockers = pulsesOf(snap.pulses, joiner.id, snap.today).filter((p) => p.blocker).slice(-2);
  if (!trend.length) return <span className="meta">{compact ? "No pulse yet" : "No weekly pulse yet"}</span>;
  const h = compact ? 20 : 28;
  return (
    <Tip
      content={
        <TipBody
          title={`${joiner.name.split(" ")[0]}'s weekly pulse${label ? ` — ${label}` : ""}`}
          lines={[...trend.map((t) => `Week of ${formatDate(t.week)}: ${faceOf(t.score).emoji} ${t.score}/5`), low ? "Low two weeks running — a health signal" : null, noHelp ? "“Not really” to having someone to ask for help, two weeks running — a belonging signal" : null, ...blockers.map((b) => `Blocked: “${b.blocker}”`)]}
        />
      }
    >
      <button type="button" className="inline-flex items-end gap-2 rounded-[8px] text-left" aria-label={`Weekly pulse: ${trend.map((t) => t.score).join(", ")} out of 5${label ? `, ${label}` : ""}`}>
        <span className="inline-flex items-end gap-[3px]" style={{ height: h }} aria-hidden>
          {trend.map((t) => (
            <span key={t.week} className="w-[7px] rounded-t-[2px] border border-edge" style={{ height: `${(t.score / 5) * 100}%`, background: t.score <= PULSE.LOW_MAX ? "var(--warn)" : "var(--accent)" }} />
          ))}
        </span>
        <span className="text-[14px] leading-5">
          <span aria-hidden>{faceOf(trend[trend.length - 1].score).emoji}</span> <span className="font-semibold">{trend[trend.length - 1].score}/5</span>
          {!compact && label && <span className={`meta ml-1 ${label === "trending down" ? "font-semibold text-fg" : ""}`}>· {label}</span>}
          {noHelp && <span className="meta ml-1 font-semibold text-fg">· no one to ask</span>}
        </span>
      </button>
    </Tip>
  );
}

/** Static mini sparkline (no tooltip) for list rows inside a button: last 6 weeks, low weeks in the warning colour. */
export function PulseSpark({ snap, joiner }: { snap: Snapshot; joiner: Employee }) {
  const trend = pulseTrend(snap.pulses, joiner.id, snap.today);
  if (!trend.length) return <span className="meta text-[12px]">no pulse</span>;
  return (
    <span className="inline-flex h-4 items-end gap-[2px]" role="img" aria-label={`Weekly pulse ${trend.map((t) => t.score).join(", ")} out of 5`}>
      {trend.map((t) => (
        <span key={t.week} className="w-[5px] rounded-t-[1px]" style={{ height: `${(t.score / 5) * 100}%`, background: t.score <= PULSE.LOW_MAX ? "var(--warn)" : "var(--accent)" }} />
      ))}
    </span>
  );
}

/** Full weekly-pulse view for a detail tab: the trend, then one row per week (score, someone to ask, blocker). */
export function PulseDetail({ snap, joiner }: { snap: Snapshot; joiner: Employee }) {
  const rows = pulsesOf(snap.pulses, joiner.id, snap.today).slice(-6).reverse();
  if (!rows.length) return <p className="meta">{joiner.name.split(" ")[0]} hasn&apos;t answered a weekly pulse yet.</p>;
  return (
    <div className="space-y-4">
      <PulseTrend snap={snap} joiner={joiner} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-[15px]">
          <thead>
            <tr className="label">
              <th className="py-1.5 pr-4 font-semibold">Week of</th>
              <th className="py-1.5 pr-4 font-semibold">How was the week</th>
              <th className="py-1.5 pr-4 font-semibold">Someone to ask</th>
              <th className="py-1.5 font-semibold">What blocked them</th>
            </tr>
          </thead>
          <tbody className="divide-y-[1.5px] divide-line border-t-[1.5px] border-line">
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="py-2 pr-4 whitespace-nowrap">{formatDate(p.week_start)}</td>
                <td className="py-2 pr-4 whitespace-nowrap">
                  <span aria-hidden>{faceOf(p.score).emoji}</span> <span className={`num ${p.score <= PULSE.LOW_MAX ? "text-bad" : ""}`}>{p.score}/5</span>
                </td>
                <td className="py-2 pr-4">{p.help == null ? <span className="meta">—</span> : p.help ? "Yes" : <b className="font-semibold">Not really</b>}</td>
                <td className="py-2">{p.blocker ? `“${p.blocker}”` : <span className="meta">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
