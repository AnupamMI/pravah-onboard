"use client";
// Arrival & relocation: the joiner's relocation kit (pre-joining answer → curated guide, Google Maps links, compare,
// Day-1 directions, their own SIMULATED check-ins) and HR's department patterns (thresholded). Managers see only
// "Arrival help suggested" (ArrivalHelpChip) — never check-in times.
import { Building2, ExternalLink, Home, MapPin, Train } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { AREAS, ARRIVAL, areaById, commuteText, compareAreas, dayOneDirections, mapsDirections, mapsSearch, OFFICE, rentText, type Area, type RelocationAnswer } from "@/lib/arrival";
import { ARRIVAL_HELP_LABEL } from "@/lib/agents/arrival";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { Section } from "./ui";

type LiveArea = { id: string; metroMin: number | null; cabMin: number | null; nearestMetro: string | null };
const MODE_WORD = { walking: "walking", driving: "by car", transit: "by metro" } as const;
/** Live Maps minutes, shown the same way as the guide: walk for short hops, metro only where it helps. */
const liveCommute = (a: Area, l: LiveArea) =>
  [`~${a.distanceKm} km`, a.commute.walk && `walk ${a.commute.walk[0]}–${a.commute.walk[1]} min`, a.commute.metro && l.metroMin !== null && `metro ${l.metroMin} min`, `auto/cab ${l.cabMin ?? "—"} min`].filter(Boolean).join(" · ");
type Source = { mode: "curated"; note: string } | { mode: "live"; note: string; attribution: string; areas: LiveArea[] };
type Kit = { answer: RelocationAnswer | null; kit: boolean; label: string; note: string; guide: string; source: Source | null };
type Mine = { label: string; checkins: { day: string; check_in: string }[] };

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.result as T;
}

export function RelocationCard({ me, day }: { me: Employee; day: number }) {
  const [kit, setKit] = useState<Kit | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setKit(await getJson<Kit>(`/api/relocation?actorId=${encodeURIComponent(me.id)}`));
      if (day >= 1) setMine(await getJson<Mine>(`/api/arrival?actorId=${encodeURIComponent(me.id)}`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [me.id, day]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <Section title="Relocation kit" subtitle="Where to stay near the Gurugram office, getting there, and Day 1" icon={Home} info="relocation">
      {err && <p className="text-[14px] font-medium text-bad" role="alert">{err}</p>}
      {!kit && !err && <div className="skeleton h-40 rounded" aria-hidden />}
      {kit && (!kit.answer || editing(kit) ? <RelocationForm me={me} answer={kit.answer} onSaved={load} /> : kit.kit ? <KitBody kit={kit} me={me} onEdit={() => setKit({ ...kit, answer: { ...kit.answer!, answered_at: "" } })} /> : <NoKit answer={kit.answer!} onEdit={() => setKit({ ...kit, answer: { ...kit.answer!, answered_at: "" } })} />)}
      {mine && mine.checkins.length > 0 && day <= ARRIVAL.FIRST_DAYS && <MyCheckins mine={mine} />}
    </Section>
  );
}
const editing = (k: Kit) => k.answer?.answered_at === "";

function RelocationForm({ me, answer, onSaved }: { me: Employee; answer: RelocationAnswer | null; onSaved: () => void }) {
  const { post } = useData();
  const [city, setCity] = useState(answer?.current_city ?? "");
  const [relocating, setRelocating] = useState<boolean | null>(answer ? answer.relocating : null);
  const [commute, setCommute] = useState(answer?.commute_minutes != null ? String(answer.commute_minutes) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (relocating === null) return setErr("Say whether you'll relocate");
    setBusy(true);
    setErr(null);
    try {
      await post("/api/relocation", { actorId: me.id, current_city: city, relocating, commute_minutes: commute.trim() ? Number(commute) : null });
      onSaved();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-4" aria-describedby="reloc-why">
      <p id="reloc-why" className="meta">Two quick questions so we can help you settle in. Only you see your answers; nothing is shared with your manager.</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block">
          <span className="label mb-1 block">Where do you live now? (city)</span>
          <input className="input w-full" value={city} onChange={(e) => setCity(e.target.value)} maxLength={ARRIVAL.CITY_MAX} required placeholder="e.g. Lucknow" autoComplete="address-level2" />
        </label>
        <fieldset>
          <legend className="label mb-1">Will you relocate for this job?</legend>
          <div className="flex gap-2">
            {[
              { v: true, l: "Yes" },
              { v: false, l: "No" },
            ].map((o) => (
              <label key={o.l} className={`chip cursor-pointer normal-case tracking-normal ${relocating === o.v ? "bg-accent-soft" : "bg-raised"}`}>
                <input type="radio" name="relocating" className="sr-only" checked={relocating === o.v} onChange={() => setRelocating(o.v)} />
                {o.l}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="label mb-1 block">Rough commute (minutes, optional)</span>
          <input className="input w-full" inputMode="numeric" pattern="[0-9]*" value={commute} onChange={(e) => setCommute(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="e.g. 40" />
        </label>
      </div>
      {err && <p className="text-[14px] font-medium text-bad" role="alert">{err}</p>}
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
    </form>
  );
}

function NoKit({ answer, onEdit }: { answer: RelocationAnswer; onEdit: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p>
        You&apos;re joining from {answer.current_city} and not relocating — no kit needed. Day 1:{" "}
        <a className="link" href={dayOneDirections(null)} target="_blank" rel="noreferrer">
          directions to the office in Google Maps <ExternalLink className="inline h-3.5 w-3.5" aria-hidden />
        </a>
        .
      </p>
      <button type="button" className="btn btn-sm" onClick={onEdit}>
        Change my answer
      </button>
    </div>
  );
}

function KitBody({ kit, me, onEdit }: { kit: Kit; me: Employee; onEdit: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const live = kit.source?.mode === "live" ? kit.source : null;
  const liveOf = (id: string) => live?.areas.find((a) => a.id === id) ?? null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));
  const cmp = compareAreas(picked);
  const from = areaById(picked[0] ?? "") as Area | null;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip bg-warn-soft normal-case tracking-normal">{kit.label}</span>
        <span className={`chip normal-case tracking-normal ${live ? "bg-accent-soft" : "bg-neutral-soft"}`}>{live ? "Live: Google Maps" : "Curated guide"}</span>
        <span className="meta">
          {kit.answer!.relocating ? `Moving from ${kit.answer!.current_city}` : `Joining from ${kit.answer!.current_city}`} ·{" "}
          <button type="button" className="link" onClick={onEdit}>
            change
          </button>
        </span>
      </div>
      <p className="meta">{kit.source?.note}</p>
      <p className="meta">{kit.note}</p>

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Areas near the office">
        {AREAS.map((a) => {
          const l = liveOf(a.id);
          const on = picked.includes(a.id);
          return (
            <li key={a.id} className={`panel flex flex-col gap-2 p-3 ${on ? "border-edge bg-accent-soft/40" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{a.name}</h3>
                <label className="chip cursor-pointer normal-case tracking-normal">
                  <input type="checkbox" className="mr-1" checked={on} onChange={() => toggle(a.id)} disabled={!on && picked.length >= 3} aria-label={`Compare ${a.name}`} />
                  Compare
                </label>
              </div>
              <p className="text-[14px]">
                <Train className="mr-1 inline h-4 w-4" aria-hidden />
                {(l ? liveCommute(a, l) : commuteText(a)).split(" · ").map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && " · "}
                    <span className="whitespace-nowrap">{part}</span>
                  </Fragment>
                ))}
              </p>
              <p className="meta">Nearest metro: {l?.nearestMetro ?? a.nearestMetro}</p>
              <p className="text-[14px]">
                PG {rentText(a.rent.pg)} · shared flat room {rentText(a.rent.sharedFlat)} <span className="meta">/ month</span>
              </p>
              <p className="meta">{a.note}</p>
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <a className="btn btn-sm" href={mapsDirections(a.mapsQuery, OFFICE.mapsQuery, a.mode)} target="_blank" rel="noreferrer" aria-label={`Directions from ${a.name} to the office (${MODE_WORD[a.mode]}, Google Maps)`}>
                  <MapPin className="h-4 w-4" aria-hidden /> Directions to office
                </a>
                <a className="link self-center text-[14px] underline underline-offset-2" href={mapsSearch(a.mapsQuery)} target="_blank" rel="noreferrer" aria-label={`View ${a.name} on Google Maps`}>
                  View area
                </a>
              </div>
            </li>
          );
        })}
      </ul>

      <div aria-live="polite">
        {cmp.areas.length >= 2 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px]">
              <caption className="label mb-2 text-left">Side by side · {GUIDE_SHORT}</caption>
              <thead>
                <tr>
                  <th scope="col" className="py-1.5 pr-3 text-left font-semibold">
                    <span className="sr-only">Measure</span>
                  </th>
                  {cmp.areas.map((a) => (
                    <th key={a.id} scope="col" className="py-1.5 pr-3 text-left font-semibold">
                      {a.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cmp.rows.map((r) => (
                  <tr key={r.label} className="border-t-[1.5px] border-line">
                    <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                      {r.label}
                    </th>
                    {r.values.map((v, i) => (
                      <td key={i} className="num py-1.5 pr-3">
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="meta">Tick “Compare” on 2 or 3 areas to see them side by side.</p>
        )}
      </div>

      <div className="panel flex flex-wrap items-center justify-between gap-3 p-3">
        <div>
          <div className="flex items-center gap-1.5 font-semibold">
            <Building2 className="h-4 w-4" aria-hidden /> Day 1{me.joining_date ? ` · ${formatDate(me.joining_date)}` : ""}, by 09:30
          </div>
          <p className="meta">
            {OFFICE.label} · nearest metro {OFFICE.metro}. Your buddy can meet you at reception.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-sm btn-primary" href={dayOneDirections(from, from?.mode ?? "transit")} target="_blank" rel="noreferrer">
            <MapPin className="h-4 w-4" aria-hidden /> Day-1 directions{from ? ` from ${from.name.split(" (")[0]}` : ""}
          </a>
          {from?.mode !== "driving" && (
            <a className="link self-center text-[14px] underline underline-offset-2" href={dayOneDirections(from, "driving")} target="_blank" rel="noreferrer">
              By cab
            </a>
          )}
        </div>
      </div>
      {live && <p className="meta">Commute times and stations: {live.attribution}.</p>}
      <p className="meta">Ask Pravah can answer “where should I stay near the office?” from this guide.</p>
    </div>
  );
}
const GUIDE_SHORT = "guide — verify before booking";

function MyCheckins({ mine }: { mine: Mine }) {
  return (
    <div className="mt-5 border-t-[1.5px] border-line pt-4">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="label">Your arrival times, first weeks</span>
        <span className="chip bg-warn-soft normal-case tracking-normal">SIMULATED</span>
      </div>
      <p className="meta mb-2">{mine.label} Only you see these. If mornings are hard while you settle in, your buddy may check in to help — never a warning.</p>
      <ul className="flex flex-wrap gap-2 text-[14px]">
        {mine.checkins.map((c) => (
          <li key={c.day} className="chip normal-case tracking-normal">
            <span className="num">{formatDate(c.day)} · {c.check_in}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ manager: only the suggestion, never times
export function arrivalHelpFor(snap: Snapshot, joinerId: string): boolean {
  return snap.nudges.some((n) => n.employee_id === joinerId && n.reason === "arrival_help" && (n.status === "proposed" || n.status === "sent"));
}
export function ArrivalHelpChip() {
  return (
    <span className="chip bg-accent-soft normal-case tracking-normal" title="The Follow-up agent suggested a supportive buddy check-in about settling in. No check-in times are shown to managers.">
      {ARRIVAL_HELP_LABEL}
    </span>
  );
}

// ------------------------------------------------------------------ HR: department patterns, thresholded
type Patterns = { label: string; notEnough: string; departments: { department: string; joiners: number; shown: boolean; suggested: number | null }[] };
export function ArrivalPatterns({ me }: { me: Employee }) {
  const [data, setData] = useState<Patterns | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getJson<Patterns>(`/api/arrival?actorId=${encodeURIComponent(me.id)}`).then(setData, (e) => setErr((e as Error).message));
  }, [me.id]);
  return (
    <Section title="Arrival support" subtitle="Settling-in help for joiners in weeks 1–4, by department — no names, no times" icon={Train} info="arrival_patterns">
      {err && <p className="text-[14px] font-medium text-bad" role="alert">{err}</p>}
      {!data && !err ? (
        <div className="skeleton h-28 rounded" aria-hidden />
      ) : data ? (
        <>
          <table className="w-full text-[14px]">
            <caption className="sr-only">Arrival help suggestions by department</caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="py-1.5 pr-3 font-semibold">Department</th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">Joiners in weeks 1–4</th>
                <th scope="col" className="py-1.5 font-semibold">Arrival help suggested</th>
              </tr>
            </thead>
            <tbody>
              {data.departments.map((d) => (
                <tr key={d.department} className="border-t-[1.5px] border-line">
                  <th scope="row" className="py-1.5 pr-3 text-left font-medium">{d.department}</th>
                  <td className="num py-1.5 pr-3">{d.shown ? d.joiners : "—"}</td>
                  <td className="py-1.5">{d.shown ? <span className="num">{d.suggested} of {d.joiners}</span> : <span className="meta">{data.notEnough}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="meta mt-3">
            <span className="chip mr-1 bg-warn-soft normal-case tracking-normal">SIMULATED</span>
            {data.label} Supportive check-ins only — no warnings, no ranking.
          </p>
        </>
      ) : null}
    </Section>
  );
}
