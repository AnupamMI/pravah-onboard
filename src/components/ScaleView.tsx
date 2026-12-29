"use client";
// HR's "Demo scale" view: ~200 SYNTHETIC joiners in 8 departments (src/lib/scale.ts), clearly labelled and kept apart
// from the brief data. Loaded only when HR switches to it (next/dynamic), computed in the browser from a fixed seed,
// never stored, never seen by the agents. The people field is ONE SVG: three <path>s (one per health band) drawn once
// per filter change, plus a single focus ring that moves — hover and arrow keys never re-render the dots.
import { ArrowLeft, Building2, Info, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatDate } from "@/lib/dates";
import { BAND_LABEL, type Band } from "@/lib/health";
import { describePerson, scaleFor, fieldLayout, filterPeople, NO_FILTERS, SCALE_DEPARTMENTS, neighbour, type FieldFilters, type FieldLayout, type ScaleData, type ScaleDept, type ScalePerson } from "@/lib/scale";
import type { Phase } from "@/lib/types";
import { PHASE_LABEL } from "@/lib/views";
import { InfoButton } from "./Tip";
import { Metric, MetricStrip, Section } from "./ui";

const BANDS: Band[] = ["on_track", "watch", "needs_support"];
const COLOR: Record<Band, string> = { on_track: "var(--ok)", watch: "var(--warn)", needs_support: "var(--bad)" };
const SHAPE_NAME: Record<Band, string> = { on_track: "filled circle", watch: "ring", needs_support: "diamond" };

/** The health shape (colour AND shape, never colour alone): ● on track, ○ watch, ◆ needs support. */
export function BandGlyph({ band, size = 12 }: { band: Band; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-7 -7 14 14" aria-hidden className="inline-block shrink-0 align-[-1px]">
      <path d={shapePath(band, 0, 0)} fill={band === "watch" ? "none" : COLOR[band]} stroke={band === "watch" ? COLOR[band] : "var(--edge)"} strokeWidth={band === "watch" ? 2.6 : 1.2} />
    </svg>
  );
}

const R = 5;
function shapePath(band: Band, x: number, y: number): string {
  if (band === "needs_support") return `M${x},${y - 6.2}L${x + 6.2},${y}L${x},${y + 6.2}L${x - 6.2},${y}Z`;
  const r = band === "watch" ? R - 0.9 : R;
  return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
}

/** Warm-up: the HR page calls this when idle (or on hover of the switch), so opening the view is instant. */
export function warmScale(today: string) {
  scaleFor(today);
}

export default function ScaleView({ today, brief }: { today: string; brief: number }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const data = useMemo(() => scaleFor(today), [today]);
  const dept = params.get("dept");
  const person = params.get("person");
  const href = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    next.set("data", "scale");
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    return `${pathname}?${next.toString()}`;
  };
  const p = person ? data.people.find((x) => x.id === person) : null;
  const d = dept && SCALE_DEPARTMENTS.some((x) => x.name === dept) ? dept : null;
  return (
    <div className="space-y-6">
      <p className="flex items-center gap-2 rounded-[10px] border-2 border-edge bg-warn-soft px-3 py-2 text-[14px]" role="note">
        <Info className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1">Made-up sample people to show Pravah at a bigger company. Your {brief} real joiners are unchanged.</span>
        <InfoButton k="scale_demo" />
      </p>
      {p ? <ScaleProfile p={p} data={data} back={href({ person: null, dept: p.department })} /> : d ? <DeptDetail data={data} dept={d} href={href} /> : <DeptCards data={data} href={href} />}
    </div>
  );
}

// ------------------------------------------------------------------ department cards
function DeptCards({ data, href }: { data: ScaleData; href: (p: Record<string, string | null>) => string }) {
  const active = data.people.filter((p) => !p.exit);
  const avg = active.length ? Math.round(active.reduce((s, p) => s + p.progress, 0) / active.length) : 0;
  const needs = active.filter((p) => p.band === "needs_support").length;
  return (
    <>
      <MetricStrip>
        <Metric label="Joiners" value={active.length} unit="active" sub={`across ${data.departments.length} departments · made-up sample`} />
        <Metric label="Avg progress" value={avg} unit="%" sub="computed from tasks, same rules" />
        <Metric label="Needs support" value={needs} unit={needs === 1 ? "person" : "people"} sub="health below 50" tone={needs ? "bad" : undefined} />
        <Metric label="Early exits" value={data.people.length - active.length} unit="people" sub="not joining or leaving" />
      </MetricStrip>
      <Section title="Departments" subtitle="Made-up sample data — pick a department to see every joiner" icon={Building2}>
        <BandLegend />
        <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {data.departments.map((d) => (
            <li key={d.name}>
              <DeptCard d={d} href={href({ dept: d.name, person: null })} />
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function BandLegend() {
  return (
    <p className="meta flex flex-wrap items-center gap-x-4 gap-y-1">
      {BANDS.map((b) => (
        <span key={b} className="inline-flex items-center gap-1.5">
          <BandGlyph band={b} /> {BAND_LABEL[b]} <span className="sr-only">({SHAPE_NAME[b]})</span>
        </span>
      ))}
    </p>
  );
}

function DeptCard({ d, href }: { d: ScaleDept; href: string }) {
  const total = d.joiners || 1;
  return (
    <Link href={href} className="card-link panel block h-full p-4" aria-label={`${d.name}: ${d.joiners} joiners, average progress ${d.avgProgress}%, ${d.bands.on_track} on track, ${d.bands.watch} watch, ${d.bands.needs_support} need support, ${d.overdueMandatory} overdue mandatory items, ${d.earlyExits} early exits`}>
      <h3 className="text-[18px] font-bold leading-6">{d.name}</h3>
      <p className="meta num">{d.joiners} joiners</p>
      <div className="mt-3 flex items-baseline gap-1">
        <span className="num text-[28px] font-semibold leading-none">{d.avgProgress}</span>
        <span className="meta">% avg progress</span>
      </div>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full border-2 border-edge bg-surface-2" aria-hidden>
        {BANDS.map((b, i) => (d.bands[b] ? <span key={b} className={i ? "border-l-2 border-edge" : ""} style={{ width: `${(d.bands[b] / total) * 100}%`, background: COLOR[b] }} /> : null))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 text-[14px]" aria-hidden>
        {BANDS.map((b) => (
          <span key={b} className="inline-flex items-center gap-1">
            <BandGlyph band={b} size={10} />
            <span className="num">{d.bands[b]}</span>
          </span>
        ))}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 border-t-2 border-hairline pt-2 text-[14px]" aria-hidden>
        <div>
          <dt className="meta">Overdue mandatory</dt>
          <dd className={`num font-semibold ${d.overdueMandatory ? "text-bad" : ""}`}>{d.overdueMandatory}</dd>
        </div>
        <div>
          <dt className="meta">Early exits</dt>
          <dd className="num font-semibold">{d.earlyExits}</dd>
        </div>
      </dl>
    </Link>
  );
}

// ------------------------------------------------------------------ department detail
function DeptDetail({ data, dept, href }: { data: ScaleData; dept: string; href: (p: Record<string, string | null>) => string }) {
  const [f, setF] = useState<FieldFilters>(NO_FILTERS);
  const d = data.departments.find((x) => x.name === dept)!;
  const managers = SCALE_DEPARTMENTS.find((x) => x.name === dept)!.managers.map((name, i) => ({ id: `scale_mgr_${SCALE_DEPARTMENTS.findIndex((x) => x.name === dept)}_${i}`, name }));
  const people = useMemo(() => filterPeople(data.people, dept, f), [data.people, dept, f]);
  const set = (patch: Partial<FieldFilters>) => setF((x) => ({ ...x, ...patch }));
  const ids = useId();
  return (
    <>
      <Link href={href({ dept: null, person: null })} className="btn btn-sm w-fit">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All departments
      </Link>
      <MetricStrip>
        <Metric label={dept} value={d.joiners} unit="joiners" sub="active · made-up sample" />
        <Metric label="Avg progress" value={d.avgProgress} unit="%" sub="computed from tasks" />
        <Metric label="Overdue mandatory" value={d.overdueMandatory} unit="items" sub="past due, required" tone={d.overdueMandatory ? "bad" : undefined} />
        <Metric label="Early exits" value={d.earlyExits} unit="people" sub="not on the field" />
      </MetricStrip>
      <Section title="People field" subtitle={`One dot per joiner in ${dept}, by journey day and health`} icon={Users}>
        <div className="mb-4 flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
          <label className="flex flex-col gap-1">
            <span className="label">Health</span>
            <select className="select py-1.5" value={f.band} onChange={(e) => set({ band: e.target.value as FieldFilters["band"] })}>
              <option value="all">All</option>
              {BANDS.map((b) => (
                <option key={b} value={b}>
                  {BAND_LABEL[b]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Phase</span>
            <select className="select py-1.5" value={f.phase} onChange={(e) => set({ phase: e.target.value as FieldFilters["phase"] })}>
              <option value="all">All</option>
              {(["pre", "onboarding", "post"] as Phase[]).map((p) => (
                <option key={p} value={p}>
                  {PHASE_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">Manager</span>
            <select className="select py-1.5" value={f.manager} onChange={(e) => set({ manager: e.target.value })}>
              <option value="all">All</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[15px] font-medium">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={f.needsHelpOnly} onChange={(e) => set({ needsHelpOnly: e.target.checked })} />
            Needs support only
          </label>
          {f !== NO_FILTERS && (
            <button type="button" className="btn btn-sm" onClick={() => setF(NO_FILTERS)}>
              Clear filters
            </button>
          )}
        </div>
        <p className="meta mb-2" aria-live="polite">
          {people.length} of {d.joiners} joiners shown
        </p>
        <BandLegend />
        <PeopleField key={JSON.stringify(f)} people={people} helpId={`${ids}-help`} onOpen={(id) => href({ person: id })} />
        <p id={`${ids}-help`} className="meta mt-2">
          Arrow keys move between dots and Enter opens the profile; on a phone, tap a dot to see who it is and tap again to open it. The same people are in the list below.
        </p>
        <PeopleList people={people} href={href} />
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ people field (one SVG)
const P = 16; // grid pitch in SVG units

/** Every dot, drawn once per layout: a faint dot matrix, then one path per band. Memoised: hover never redraws it. */
const DotLayer = memo(function DotLayer({ layout, people }: { layout: FieldLayout; people: Map<string, ScalePerson> }) {
  const paths = useMemo(() => {
    const out: Record<Band, string> = { on_track: "", watch: "", needs_support: "" };
    for (const d of layout.dots) {
      const p = people.get(d.id)!;
      out[p.band] += shapePath(p.band, d.col * P + P / 2, d.row * P + P / 2);
    }
    let grid = "";
    for (let c = 0; c < layout.cols; c++) {
      if (!layout.zones.some((z) => c >= z.col && c < z.col + z.cols)) continue;
      for (let r = 0; r < layout.rows; r++) grid += `M${c * P + P / 2 - 1.2},${r * P + P / 2}a1.2,1.2 0 1,0 2.4,0a1.2,1.2 0 1,0 -2.4,0`;
    }
    return { ...out, grid };
  }, [layout, people]);
  return (
    <>
      <path d={paths.grid} fill="var(--hairline)" />
      {layout.zones.slice(1).map((z) => (
        <line key={z.phase} x1={z.col * P - P / 2} x2={z.col * P - P / 2} y1={0} y2={layout.rows * P} stroke="var(--edge)" strokeWidth={1.5} strokeDasharray="2 4" />
      ))}
      <path d={paths.on_track} fill={COLOR.on_track} stroke="var(--edge)" strokeWidth={1.2} />
      <path d={paths.watch} fill="none" stroke={COLOR.watch} strokeWidth={2.6} />
      <path d={paths.needs_support} fill={COLOR.needs_support} stroke="var(--edge)" strokeWidth={1.2} />
    </>
  );
});

function PeopleField({ people, helpId, onOpen }: { people: ScalePerson[]; helpId: string; onOpen: (id: string) => string }) {
  const layout = useMemo(() => fieldLayout(people), [people]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const at = useMemo(() => new Map(layout.dots.map((d, i) => [`${d.col},${d.row}`, i])), [layout]);
  const [active, setActive] = useState(-1);
  const [hover, setHover] = useState(-1);
  const scroller = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const touch = useRef(false);
  const router = useRouter();
  const W = layout.cols * P;
  const H = layout.rows * P;
  const shown = hover >= 0 ? hover : active;
  const dot = shown >= 0 ? layout.dots[shown] : null;
  const person = dot ? byId.get(dot.id)! : null;
  const outer = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ left: number; top: number } | null>(null);
  // The hover card sits OUTSIDE the scrolling field (so it's never clipped), placed over the dot in pixels.
  useLayoutEffect(() => {
    const place = () => {
      if (!dot || !svg.current || !outer.current) return setTip(null);
      const r = svg.current.getBoundingClientRect();
      const o = outer.current.getBoundingClientRect();
      const x = r.left - o.left + ((dot.col * P + P / 2) / W) * r.width;
      const y = r.top - o.top + ((dot.row * P) / H) * r.height - 6;
      setTip({ left: Math.max(0, Math.min(o.width - 256, x - 128)), top: y });
    };
    place();
    const el = scroller.current;
    el?.addEventListener("scroll", place);
    return () => el?.removeEventListener("scroll", place);
  }, [dot, W, H]);
  const open = (i: number) => {
    router.push(onOpen(layout.dots[i].id));
  };
  // Keep the focused dot in view when the field scrolls sideways (narrow screens).
  useEffect(() => {
    const el = scroller.current;
    if (!el || active < 0) return;
    const x = ((layout.dots[active].col * P + P / 2) / W) * el.scrollWidth;
    if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = x - el.clientWidth / 2;
  }, [active, layout, W]);
  const indexAt = (e: React.PointerEvent | React.MouseEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const col = Math.floor((((e.clientX - r.left) / r.width) * W) / P);
    const row = Math.floor((((e.clientY - r.top) / r.height) * H) / P);
    return at.get(`${col},${row}`) ?? -1;
  };
  if (!people.length) return <p className="panel my-3 p-4 text-fg-2">No joiners match these filters.</p>;
  return (
    <div className="relative" ref={outer}>
      <p className="sr-only" aria-live="polite">
        {active >= 0 && hover < 0 && person ? describePerson(person) : ""}
      </p>
      <div
        ref={scroller}
        tabIndex={0}
        role="group"
        aria-roledescription="people field"
        aria-label={`People field: ${people.length} joiners`}
        aria-describedby={helpId}
        className="overflow-x-auto rounded-[10px] border-2 border-edge bg-surface p-2 outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onFocus={() => active < 0 && setActive(0)}
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            setHover(-1);
            setActive((i) => neighbour(layout, i, e.key));
          } else if ((e.key === "Enter" || e.key === " ") && active >= 0) {
            e.preventDefault();
            open(active);
          } else if (e.key === "Escape") setActive(-1);
        }}
      >
        <div className="relative min-w-[680px]">
          <svg
            ref={svg}
            viewBox={`0 0 ${W} ${H}`}
            className="block h-auto w-full cursor-pointer touch-manipulation"
            style={{ aspectRatio: `${W} / ${H}` }}
            aria-hidden
            onPointerDown={(e) => (touch.current = e.pointerType !== "mouse")}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse") return;
              const i = indexAt(e);
              if (i !== hover) setHover(i);
            }}
            onPointerLeave={() => setHover(-1)}
            onClick={(e) => {
              const i = indexAt(e);
              if (i < 0) return;
              // Touch: the first tap shows who it is, a second tap on the same dot opens the profile.
              if (touch.current && i !== active) setActive(i);
              else open(i);
            }}
          >
            <DotLayer layout={layout} people={byId} />
            {dot && <circle cx={dot.col * P + P / 2} cy={dot.row * P + P / 2} r={8.5} fill="none" stroke="var(--ink)" strokeWidth={2} />}
          </svg>
          <div className="relative mt-1 h-5 text-[12px] font-semibold" aria-hidden>
            {layout.zones.map((z) => (
              <span key={z.phase} className="absolute top-0 truncate" style={{ left: `${(z.col / layout.cols) * 100}%`, width: `${(z.cols / layout.cols) * 100}%` }}>
                {z.label}
              </span>
            ))}
          </div>
        </div>
      </div>
      {person && dot && tip && (
        <div
          className="pointer-events-none absolute z-20 w-64 rounded-[10px] border-2 border-edge bg-raised p-2.5 text-[14px] shadow-[3px_3px_0_var(--shadow-ink)]"
          style={{ left: tip.left, top: tip.top, transform: "translateY(-100%)" }}
          aria-hidden
        >
          <p className="font-semibold">{person.name}</p>
          <p className="meta">
            {person.day < 1 ? `Joins in ${1 - person.day} d` : `Day ${person.day}`} · {person.progress}% done
          </p>
          <p className="mt-1 inline-flex items-center gap-1.5">
            <BandGlyph band={person.band} /> {BAND_LABEL[person.band]} · health {person.score}
          </p>
          {person.reason && <p className="meta mt-1 line-clamp-2">{person.reason}</p>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ list alternative
function PeopleList({ people, href }: { people: ScalePerson[]; href: (p: Record<string, string | null>) => string }) {
  const rows = useMemo(() => [...people].sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)), [people]);
  return (
    <details className="mt-4">
      <summary className="btn btn-sm w-fit cursor-pointer">List view ({people.length} people, lowest health first)</summary>
      <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="People list">
        <table className="w-full min-w-[640px] text-left text-[14px]">
          <caption className="sr-only">Joiners on the people field, lowest health first</caption>
          <thead>
            <tr className="border-b-2 border-edge">
              <th scope="col" className="py-1.5 pr-3">Name</th>
              <th scope="col" className="py-1.5 pr-3">Journey day</th>
              <th scope="col" className="py-1.5 pr-3">Progress</th>
              <th scope="col" className="py-1.5 pr-3">Health</th>
              <th scope="col" className="py-1.5">Top reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-b border-hairline align-top">
                <td className="py-1.5 pr-3">
                  <Link href={href({ person: p.id })} className="font-medium underline underline-offset-2">
                    {p.name}
                  </Link>
                </td>
                <td className="num py-1.5 pr-3">{p.day < 1 ? `Joins in ${1 - p.day} d` : `Day ${p.day}`}</td>
                <td className="num py-1.5 pr-3">{p.progress}%</td>
                <td className="py-1.5 pr-3 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">
                    <BandGlyph band={p.band} /> {BAND_LABEL[p.band]} <span className="num">{p.score}</span>
                  </span>
                </td>
                <td className="py-1.5 text-fg-2">{p.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ------------------------------------------------------------------ read-only profile
function ScaleProfile({ p, data, back }: { p: ScalePerson; data: ScaleData; back: string }) {
  const s = data.summaries.get(p.id)!;
  const signals = s.health.signals.filter((x) => x.key !== "floor").sort((a, b) => a.points - b.points);
  const phases: Phase[] = ["pre", "onboarding", "post"];
  return (
    <>
      <Link href={back} className="btn btn-sm w-fit">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Back to {p.department}
      </Link>
      <section className="card" aria-label={`${p.name} (sample profile)`}>
        <p className="label">Made-up sample profile · read-only</p>
        <h2 className="mt-1 text-[26px] font-bold leading-8">{p.name}</h2>
        <p className="meta mt-1">
          {SCALE_DEPARTMENTS.find((d) => d.name === p.department)!.designation} · {p.department} · manager {p.manager} · {p.day < 1 ? `joins in ${1 - p.day} days` : `Day ${p.day}`} (joined {formatDate(s.joiner.joining_date!)})
        </p>
        <div className="mt-4" />
        <MetricStrip>
          <Metric label="Progress" value={p.progress} unit="%" sub={`${p.expected}% expected by today`} />
          <Metric label="Health" value={p.score} unit="/ 100" sub={BAND_LABEL[p.band]} tone={p.band === "needs_support" ? "bad" : p.band === "on_track" ? "ok" : undefined} />
          <Metric label="Overdue mandatory" value={p.overdueMandatory} unit="items" sub="past due, required" />
        </MetricStrip>
        <h3 className="mt-5 text-[18px] font-bold">Why this health score</h3>
        {signals.length ? (
          <ul className="mt-2 space-y-1.5">
            {signals.map((x) => (
              <li key={x.key} className="flex gap-2">
                <span className="num w-10 shrink-0 font-semibold text-bad">{x.points}</span>
                <span>
                  <b className="font-semibold">{x.label}</b> — {x.detail}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-fg-2">No signals: everything due is done.</p>
        )}
        <h3 className="mt-5 text-[18px] font-bold">Plan</h3>
        <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-3">
          {phases.map((ph) => (
            <div key={ph} className="panel p-3">
              <p className="label mb-2">
                {PHASE_LABEL[ph]} · {s.phases[ph].pct}%
              </p>
              <ul className="space-y-1 text-[14px]">
                {s.tasks
                  .filter((t) => t.phase === ph)
                  .map((t) => (
                    <li key={t.id} className="flex justify-between gap-2">
                      <span className={t.status === "completed" ? "text-fg-2 line-through decoration-1" : ""}>{t.title}</span>
                      <span className="meta shrink-0">{t.status === "completed" ? "done" : s.overdue.some((o) => o.id === t.id) ? "overdue" : t.status.replace("_", " ")}</span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
