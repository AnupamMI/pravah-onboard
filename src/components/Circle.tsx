"use client";
// Joiner Circle — the joiners' own space: an opt-in profile (off by default, area level only), commute buddies
// (only between people who BOTH opted in; "Say hi" is an in-app intro the other person can accept or ignore),
// a flat/PG board (posts expire after 14 days) and an async thread for the joining cohort. Every post is screened by
// the Helpdesk with the anonymous-question rules; anyone can report a post, which hides it until HR looks.
import { ExternalLink, Flag, Home, MessageCircle, ShieldAlert, Train, UserRound, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { AREAS } from "@/lib/arrival";
import { CIRCLE, COMMUTE_LABEL, COMMUTE_MODES, cohortLabel, INTEREST_SUGGESTIONS, type BuddySuggestion, type CircleProfile, type CommuteMode } from "@/lib/circle";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import type { PostView } from "@/lib/server/circle";
import { Empty, Section } from "./ui";

type Safety = { title: string; text: string; routes: readonly { label: string; detail: string }[] };
type CircleData = {
  role: "joiner" | "hr";
  today: string;
  profile: CircleProfile | null;
  suggestions: BuddySuggestion[];
  incoming: { id: string; from: { id: string; name: string; department: string }; reason: string; created_on: string }[];
  cohort: string | null;
  cohorts: string[];
  board: PostView[];
  threads: PostView[];
  replies: PostView[];
  channel: { url: string; label: string };
};
type Tab = "profile" | "buddies" | "board" | "thread";
const TABS: { key: Tab; label: string; icon: typeof Users }[] = [
  { key: "profile", label: "My profile", icon: UserRound },
  { key: "buddies", label: "Commute buddies", icon: Train },
  { key: "board", label: "Flat / PG board", icon: Home },
  { key: "thread", label: "Cohort thread", icon: MessageCircle },
];

function useCircle(snap: Snapshot, me: Employee) {
  const { post } = useData();
  const [data, setData] = useState<CircleData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const stamp = `${snap.today}|${snap.events[0]?.id ?? ""}`;
  const load = useCallback(() => post<CircleData>("/api/circle", { action: "get", actorId: me.id }).then(setData, (e) => setErr((e as Error).message)), [post, me.id]);
  useEffect(() => {
    let live = true;
    post<CircleData>("/api/circle", { action: "get", actorId: me.id }).then(
      (d) => live && setData(d),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [post, me.id, stamp]);
  return { data, err, load, post };
}

export function JoinerCircle({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { data, err, load, post } = useCircle(snap, me);
  const [tab, setTab] = useState<Tab>("profile");
  const run = async (body: Record<string, unknown>) => {
    const r = await post<unknown>("/api/circle", { ...body, actorId: me.id });
    await load();
    return r;
  };
  return (
    <Section title="Joiner Circle" subtitle="Meet other new joiners — commute buddies, flat/PG leads and your cohort's thread. Everything here is opt-in" icon={Users} id="joiner-circle">
      <div role="group" aria-label="Joiner Circle sections" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-pressed={tab === t.key} className={`btn btn-sm ${tab === t.key ? "bg-accent-soft" : ""}`} onClick={() => setTab(t.key)}>
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
            {t.key === "buddies" && data && data.incoming.length > 0 && <span className="chip ml-1 bg-warn-soft">{data.incoming.length}</span>}
          </button>
        ))}
      </div>
      <div className="min-h-[260px]">
        {!data ? (
          err ? <p className="font-medium text-bad" role="alert">{err}</p> : <p className="meta">Loading…</p>
        ) : tab === "profile" ? (
          <ProfileForm key={data.profile?.updated_on ?? "new"} profile={data.profile!} run={run} />
        ) : tab === "buddies" ? (
          <Buddies data={data} run={run} onProfile={() => setTab("profile")} />
        ) : tab === "board" ? (
          <Board data={data} run={run} />
        ) : (
          <Thread data={data} run={run} />
        )}
      </div>
    </Section>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [safety, setSafety] = useState<Safety | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    setSafety(null);
    try {
      const r = (await fn()) as { route?: string; text?: string; safety?: Safety } | undefined;
      if (r?.route === "safety" && r.safety) setSafety(r.safety);
      else if (r?.route === "held") setMsg({ ok: false, text: r.text ?? "Held for HR" });
      else setMsg({ ok: true, text: ok });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const out = (
    <div aria-live="polite" className="text-[14px]">
      {msg && <p className={`mt-2 font-medium ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
      {safety && <SafetyBox s={safety} />}
    </div>
  );
  return { busy, act, out };
}

function SafetyBox({ s }: { s: Safety }) {
  return (
    <div className="mt-3 rounded-[10px] border-2 border-edge bg-warn-soft p-3" role="alert">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldAlert className="h-4 w-4" aria-hidden /> {s.title}
      </p>
      <p className="mt-1">Your post isn&apos;t shown in the Circle. It was passed to the confidential route below — please also reach out directly:</p>
      <ul className="mt-2 space-y-1">
        {s.routes.map((r) => (
          <li key={r.label}>
            <b>{r.label}:</b> {r.detail}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProfileForm({ profile, run }: { profile: CircleProfile; run: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [p, setP] = useState(profile);
  const [other, setOther] = useState(!!profile.area_text);
  const [custom, setCustom] = useState("");
  const { busy, act, out } = useAction();
  const set = (patch: Partial<CircleProfile>) => setP((x) => ({ ...x, ...patch }));
  const toggleInterest = (i: string) => set({ interests: p.interests.includes(i) ? p.interests.filter((x) => x !== i) : p.interests.length < CIRCLE.MAX_INTERESTS ? [...p.interests, i] : p.interests });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void act(() => run({ action: "profile", opted_in: p.opted_in, area_id: other ? null : p.area_id, area_text: other ? p.area_text : null, commute_mode: p.commute_mode, hometown: p.hometown, interests: p.interests }), p.opted_in ? "Saved — you're visible to other opted-in joiners" : "Saved — you're hidden from the Circle");
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <p className="rounded-[10px] border-2 border-edge bg-accent-soft px-3 py-2 text-[14px] font-medium">
        Everything is optional and off by default. Area level only — never an address. No location tracking. Edit or hide it any time.
      </p>
      <label className="flex min-h-11 items-center gap-3 font-semibold">
        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={p.opted_in} onChange={(e) => set({ opted_in: e.target.checked })} />
        Show me in the Joiner Circle
      </label>
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2" disabled={!p.opted_in}>
        <legend className="sr-only">What other opted-in joiners can see</legend>
        <label className="flex flex-col gap-1">
          <span className="label">Neighbourhood</span>
          <select
            className="select py-2"
            value={other ? "__other" : (p.area_id ?? "")}
            onChange={(e) => {
              const v = e.target.value;
              setOther(v === "__other");
              set({ area_id: v && v !== "__other" ? v : null, area_text: v === "__other" ? p.area_text : null });
            }}
          >
            <option value="">Don&apos;t share</option>
            {AREAS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="__other">Other area (type it)</option>
          </select>
        </label>
        {other && (
          <label className="flex flex-col gap-1">
            <span className="label">Area name (not an address)</span>
            <input className="input py-2" value={p.area_text ?? ""} maxLength={60} onChange={(e) => set({ area_text: e.target.value })} placeholder="e.g. Sector 45" />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="label">Commute</span>
          <select className="select py-2" value={p.commute_mode ?? ""} onChange={(e) => set({ commute_mode: (e.target.value || null) as CommuteMode | null })}>
            <option value="">Don&apos;t share</option>
            {COMMUTE_MODES.map((m) => (
              <option key={m} value={m}>
                {COMMUTE_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">Hometown</span>
          <input className="input py-2" value={p.hometown ?? ""} maxLength={60} onChange={(e) => set({ hometown: e.target.value })} placeholder="e.g. Jaipur" />
        </label>
        <div className="sm:col-span-2">
          <span className="label">Interests (up to {CIRCLE.MAX_INTERESTS})</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {[...new Set([...INTEREST_SUGGESTIONS, ...p.interests])].map((i) => (
              <button key={i} type="button" aria-pressed={p.interests.includes(i)} className={`chip min-h-9 normal-case tracking-normal ${p.interests.includes(i) ? "bg-accent-soft" : "bg-surface"}`} onClick={() => toggleInterest(i)}>
                {i}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <input className="input py-2" aria-label="Add your own interest" value={custom} maxLength={30} onChange={(e) => setCustom(e.target.value)} placeholder="Add your own" />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                if (custom.trim().length >= 2) toggleInterest(custom.trim());
                setCustom("");
              }}
            >
              Add
            </button>
          </div>
        </div>
      </fieldset>
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      {out}
    </form>
  );
}

function Buddies({ data, run, onProfile }: { data: CircleData; run: (b: Record<string, unknown>) => Promise<unknown>; onProfile: () => void }) {
  const { busy, act, out } = useAction();
  if (!data.profile?.opted_in)
    return (
      <Empty title="You're not in the Circle yet">
        Commute buddies only show people who opted in — and only to people who opted in too.{" "}
        <button type="button" className="font-semibold underline underline-offset-2" onClick={onProfile}>
          Set up your profile
        </button>
      </Empty>
    );
  return (
    <div className="space-y-4">
      {data.incoming.length > 0 && (
        <ul className="space-y-2">
          {data.incoming.map((i) => (
            <li key={i.id} className="panel flex flex-wrap items-center justify-between gap-2 p-3">
              <span>
                <b>{i.from.name}</b> ({i.from.department}) says hi · <span className="meta">{i.reason}</span>
              </span>
              <span className="flex gap-2">
                <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => act(() => run({ action: "answer", id: i.id, accept: true }), "Connected — say hello in person!")}>
                  Accept
                </button>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(() => run({ action: "answer", id: i.id, accept: false }), "Ignored — they aren't told")}>
                  Ignore
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.suggestions.length === 0 ? (
        <Empty title="No matches yet">When another opted-in joiner lives in your area or takes the same metro line, they show up here.</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.suggestions.map((s) => (
            <li key={s.employee.id} className="panel space-y-1.5 p-3">
              <p className="font-semibold">
                {s.employee.name} <span className="meta font-normal">· {s.employee.department}</span>
              </p>
              <span className="chip bg-accent-soft normal-case tracking-normal">{s.reason}</span>
              <p className="meta">
                {[s.profile.area, s.profile.commute_mode && COMMUTE_LABEL[s.profile.commute_mode], s.profile.hometown && `from ${s.profile.hometown}`].filter(Boolean).join(" · ")}
                {s.profile.interests.length > 0 && ` · likes ${s.profile.interests.join(", ")}`}
              </p>
              {!s.intro ? (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(() => run({ action: "hi", toId: s.employee.id }), `Said hi to ${s.employee.name.split(" ")[0]} — they can accept or ignore`)}>
                  Say hi
                </button>
              ) : s.intro.status === "accepted" ? (
                <p className="font-medium text-ok">Connected</p>
              ) : (
                <p className="meta">{s.intro.from_id === s.employee.id ? "Wants to say hi — see above" : "Said hi"}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {out}
    </div>
  );
}

function PostCard({ p, run, children }: { p: PostView; run: (b: Record<string, unknown>) => Promise<unknown>; children?: React.ReactNode }) {
  const { busy, act, out } = useAction();
  return (
    <article className="panel p-3" aria-label={p.title ?? `Reply by ${p.author?.name ?? "a joiner"}`}>
      {p.title && <h4 className="font-semibold">{p.title}</h4>}
      <p className="whitespace-pre-wrap">{p.body}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="meta">
          {p.author?.name ?? "A joiner"} · {formatDate(p.created_on)}
          {p.expires_on && ` · disappears after ${formatDate(p.expires_on)}`}
        </span>
        {p.mine && p.status !== "visible" && <span className="chip bg-warn-soft normal-case tracking-normal">Not shown — {p.hidden_reason ?? "hidden"}</span>}
        {!p.mine && p.status === "visible" && (
          <button type="button" className="inline-flex min-h-9 items-center gap-1 text-[13px] underline underline-offset-2" disabled={busy} aria-label={`Report ${p.title ? `“${p.title}”` : "this reply"}`} onClick={() => act(() => run({ action: "report", postId: p.id }), "Reported — it's hidden until HR looks at it")}>
            <Flag className="h-3.5 w-3.5" aria-hidden /> Report
          </button>
        )}
      </div>
      {out}
      {children}
    </article>
  );
}

function Composer({ kind, run, parentId, label }: { kind: "flat" | "thread" | "reply"; run: (b: Record<string, unknown>) => Promise<unknown>; parentId?: string; label: string }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const { busy, act, out } = useAction();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await act(() => run({ action: "post", kind, title: kind === "reply" ? null : title, body, parentId: parentId ?? null }), "Posted");
    if (ok) {
      setTitle("");
      setBody("");
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      {kind !== "reply" && (
        <label className="flex flex-col gap-1">
          <span className="label">Title</span>
          <input className="input py-2" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "flat" ? "e.g. Looking for a flatmate near MG Road from 1 Jan" : "e.g. Anyone figured out the cab policy?"} />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className={kind === "reply" ? "sr-only" : "label"}>{kind === "reply" ? label : "Message"}</span>
        <textarea className="input min-h-20 py-2" value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} placeholder={kind === "reply" ? "Write a reply" : "Area level only — no addresses or phone numbers"} />
      </label>
      <button type="submit" className={kind === "reply" ? "btn btn-sm" : "btn-primary btn-sm"} disabled={busy || body.trim().length < 3 || (kind !== "reply" && title.trim().length < 3)}>
        {busy ? "Posting…" : label}
      </button>
      {out}
    </form>
  );
}

function Board({ data, run }: { data: CircleData; run: (b: Record<string, unknown>) => Promise<unknown> }) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="space-y-3">
        {data.board.length === 0 ? <Empty title="No flat or PG posts right now">Posts disappear {CIRCLE.FLAT_DAYS} days after they&apos;re posted.</Empty> : data.board.map((p) => <PostCard key={p.id} p={p} run={run} />)}
      </div>
      <div className="panel p-3">
        <h3 className="mb-2 font-semibold">Post on the board</h3>
        <p className="meta mb-2">Visible to all joiners for {CIRCLE.FLAT_DAYS} days. Screened by the Helpdesk; anyone can report a post.</p>
        <Composer kind="flat" run={run} label="Post" />
      </div>
    </div>
  );
}

function Thread({ data, run }: { data: CircleData; run: (b: Record<string, unknown>) => Promise<unknown> }) {
  if (!data.cohort) return <Empty title="No cohort yet">Your cohort is set by your joining date.</Empty>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[18px] font-semibold">{cohortLabel(data.cohort)}</h3>
        <span className="flex flex-col items-end gap-0.5">
          <a href={data.channel.url} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
            <ExternalLink className="h-4 w-4" aria-hidden /> Open cohort channel
          </a>
          <span className="meta text-[12px]">{data.channel.label}</span>
        </span>
      </div>
      <p className="meta">Async posts and replies — no real-time chat. Questions asked here help HR spot what the documents don&apos;t answer (counted, never named).</p>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-3">
          {data.threads.length === 0 ? (
            <Empty title="No posts yet">Start the conversation for your cohort.</Empty>
          ) : (
            data.threads.map((t) => (
              <PostCard key={t.id} p={t} run={run}>
                <div className="mt-3 space-y-2 border-l-2 border-hairline pl-3">
                  {data.replies
                    .filter((r) => r.parent_id === t.id)
                    .map((r) => (
                      <PostCard key={r.id} p={r} run={run} />
                    ))}
                  {t.status === "visible" && <Composer kind="reply" run={run} parentId={t.id} label="Reply" />}
                </div>
              </PostCard>
            ))
          )}
        </div>
        <div className="panel p-3">
          <h3 className="mb-2 font-semibold">New post for your cohort</h3>
          <Composer kind="thread" run={run} label="Post" />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ HR: moderation
type Moderation = { flagged: PostView[]; live: PostView[]; counts: { posts: number; live: number; flagged: number; ic: number } };
const STATUS_TEXT: Record<string, string> = { hidden: "Hidden", held: "Held by Helpdesk", ic_routed: "Routed to Internal Committee", visible: "Shown" };

export function CircleModeration({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const [data, setData] = useState<Moderation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stamp = `${snap.today}|${snap.events[0]?.id ?? ""}`;
  useEffect(() => {
    let live = true;
    post<Moderation>("/api/circle", { action: "moderation", actorId: me.id }).then(
      (d) => live && setData(d),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [post, me.id, stamp]);
  const moderate = async (id: string, op: "hide" | "restore") => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/circle", { action: "moderate", actorId: me.id, postId: id, op });
      setData(await post<Moderation>("/api/circle", { action: "moderation", actorId: me.id }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const row = (p: PostView) => (
    <li key={p.id} className="panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip normal-case tracking-normal ${p.status === "ic_routed" ? "bg-bad-soft" : p.status === "visible" ? "bg-neutral-soft" : "bg-warn-soft"}`}>{STATUS_TEXT[p.status]}</span>
        <span className="meta">
          {p.kind === "flat" ? "Flat / PG board" : p.cohort ? cohortLabel(p.cohort) : "Thread"} · {p.author?.name} · {formatDate(p.created_on)}
          {(p.reports ?? 0) > 0 && ` · ${p.reports} report${p.reports === 1 ? "" : "s"}`}
          {p.hidden_reason && ` · ${p.hidden_reason}`}
        </span>
      </div>
      {p.title && <p className="mt-1 font-semibold">{p.title}</p>}
      <p className="whitespace-pre-wrap">{p.body}</p>
      <div className="mt-2">
        {p.status === "ic_routed" ? (
          <p className="meta">With the Internal Committee — not moderated here.</p>
        ) : p.status === "visible" ? (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => moderate(p.id, "hide")}>
            Hide
          </button>
        ) : (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => moderate(p.id, "restore")}>
            Restore
          </button>
        )}
      </div>
    </li>
  );
  return (
    <Section title="Joiner Circle" subtitle="Moderation: posts the Helpdesk held or routed, reported posts, and the latest live posts. Hiding needs your click" icon={Users} id="joiner-circle" count={data?.counts.flagged}>
      {!data ? (
        err ? <p className="font-medium text-bad" role="alert">{err}</p> : <p className="meta min-h-24">Loading…</p>
      ) : (
        <div className="space-y-5">
          <p className="meta num">
            {data.counts.posts} posts · {data.counts.live} shown · {data.counts.flagged} flagged · {data.counts.ic} routed to the Internal Committee
          </p>
          <div>
            <h3 className="mb-2 font-semibold">Needs a look</h3>
            {data.flagged.length === 0 ? <Empty title="Nothing flagged">Reported, held and routed posts show up here.</Empty> : <ul className="space-y-2">{data.flagged.map(row)}</ul>}
          </div>
          <details>
            <summary className="cursor-pointer font-semibold">Latest live posts ({data.live.length})</summary>
            <ul className="mt-2 space-y-2">{data.live.map(row)}</ul>
          </details>
          {err && <p className="font-medium text-bad" role="alert">{err}</p>}
        </div>
      )}
    </Section>
  );
}
