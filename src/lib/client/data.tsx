"use client";
// One shared snapshot for every dashboard, kept fresh by Supabase Realtime (or 2 s polling in memory mode).
// Flow: a write in any tab → server route updates Postgres → Realtime pushes the row change to every
// subscribed browser → each refetches /api/state → all three dashboards re-render within ~1 s.
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { realtimeClient } from "./realtime";
import { currentViewer, stateUrl, takePrefetchedState } from "./statePrefetch";
import { whenIdle } from "./afterPaint";
import { usePathname } from "next/navigation";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { formatDate } from "@/lib/dates";
import { deferAction, onPageLeave, type Deferred } from "./deferred";
import { PREVIEW_NOTE } from "@/lib/preview";
import type { AppEvent, Snapshot } from "@/lib/types";
import { AUTOPILOT_ACTOR, AUTOPILOT_NAME } from "@/lib/autopilot";

const REALTIME_TABLES = ["tasks", "feedback", "nudges", "events", "agent_messages", "app_clock", "pulses"] as const;

/** POSTs that only read (or end the preview): allowed while the time slider previews another date. */
const PREVIEW_OK = new Set(["/api/clock", "/api/assistant", "/api/attention-insights", "/api/expectations", "/api/review", "/api/verify"]);

/** True when this write must wait: the browser previews another date (the server refuses it too). */
export function blockedByPreview(snap: Pick<Snapshot, "preview"> | null, url: string, read?: boolean): boolean {
  return !!snap?.preview && !read && !PREVIEW_OK.has(url.split("?")[0]);
}

/** Identifies this browser tab, so it can tell its own writes from writes made elsewhere. */
/** Events the Autopilot run summary covers (src/components/Agents.tsx › useAutopilotRunToast): its approvals of queue
 *  proposals. Welcome emails it sends (draft.auto_approved) aren't queue items and keep their own toast. */
const autopilotSummarised = (action: string) => action === "nudge.auto_approved";
const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : "tab";

/** verified = teal check · approval = amber (approvals, escalations, conflicts) · plan = teal arrow · info = teal dot. */
export type ToastKind = "verified" | "approval" | "plan" | "info";
/** live: a change made elsewhere ("Live update ·"). Otherwise a confirmation of this tab's own action. */
export type Toast = {
  id: number;
  text: string;
  kind: ToastKind;
  live: boolean;
  /** A button on the toast (e.g. Undo). */
  action?: { label: string; onClick: () => void };
  /** Stays until removed by code (the undo toast lives exactly as long as its window). */
  sticky?: boolean;
  /** Counts down to this time (ms since epoch). */
  until?: number;
};
/** How long a toast stays (the timer pauses while the pointer is over it). */
export const TOAST_MS = 6000;
export const TOAST_MAX = 3;

export function toastKind(e: Pick<AppEvent, "action" | "after">): ToastKind {
  const after = (e.after ?? {}) as Record<string, unknown>;
  switch (e.action) {
    case "task.verified":
      return "verified";
    case "quiz.attempted":
      return after.passed ? "verified" : "info";
    case "task.status_changed":
      return after.status === "completed" && after.verified_by ? "verified" : "info";
    case "nudge.sent_simulated":
    case "nudge.auto_approved":
    case "task.verification_requested":
    case "task.verification_rejected":
      return "approval";
    case "agents.run":
      return Number(after.created ?? 0) > 0 ? "approval" : "info";
    case "nudge.plan_change_approved":
      return "plan";
    default:
      return "info";
  }
}

interface DataCtx {
  snap: Snapshot | null;
  error: string | null;
  /** Changes made elsewhere (other tab / person). Shown as floating toasts, never inside the header. */
  toasts: Toast[];
  /** Show a toast for this tab's own action (e.g. "Verified — …"). */
  notify: (text: string, kind?: ToastKind) => void;
  /**
   * Approve with undo: `run` (the real write) starts only after UNDO_MS; Undo before then writes nothing.
   * `pending[key]` = when it will run, so the card can show the countdown.
   */
  approveLater: (key: string, label: string, url: string, body: Record<string, unknown>) => void;
  /**
   * Several approvals with one undo window and one toast ("Approve all reminders for Sneha"). Each item is still its own
   * write with its own conflict check — exactly as if approved one by one.
   */
  approveManyLater: (items: { key: string; label: string; url: string; body: Record<string, unknown> }[], label: string) => void;
  undo: (key: string) => void;
  pending: Record<string, number>;
  dismiss: (id: number) => void;
  sync: "realtime" | "polling" | "connecting";
  refresh: () => Promise<void>;
  /** Refetch if the person this page is viewed as changed (each person gets only the events they may see). */
  ensureViewer: () => void;
  /** read: a POST that only reads (e.g. Joiner Circle "get") — no refetch of the shared data afterwards. */
  post: <T = unknown>(url: string, body: Record<string, unknown>, init?: { keepalive?: boolean; read?: boolean }) => Promise<T>;
}

const Ctx = createContext<DataCtx | null>(null);

/** Pages that don't show the shared data: it loads when the browser is idle (ready for the next click), with no live updates. */
const QUIET_PATHS = new Set(["/", "/verify", "/demo"]);

export function DataProvider({ children }: { children: React.ReactNode }) {
  const quiet = QUIET_PATHS.has(usePathname() ?? "");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const lastText = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [realtime, setRealtime] = useState<"realtime" | "connecting">("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEventId = useRef<string | null>(null);
  const lastViewer = useRef<string | null>(null);
  const snapRef = useRef<Snapshot | null>(null);
  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);
  const toastSeq = useRef(0);
  // Each toast removes itself after TOAST_MS (see <Toasts>), so hovering can pause it.
  const push = useCallback((text: string, kind: ToastKind, live: boolean) => {
    const toast: Toast = { id: ++toastSeq.current, text, kind, live };
    setToasts((list) => [...list, toast].slice(-TOAST_MAX));
  }, []);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const notify = useCallback((text: string, kind: ToastKind = "info") => push(text, kind, false), [push]);

  const [pending, setPending] = useState<Record<string, number>>({});
  const deferred = useRef(new Map<string, { d: Deferred; toastId: number }>());
  const settle = useCallback((key: string) => {
    const entry = deferred.current.get(key);
    deferred.current.delete(key);
    setPending((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
    // A shared toast ("Approve all") stays while any of its approvals is still waiting.
    if (entry && ![...deferred.current.values()].some((e) => e.toastId === entry.toastId)) setToasts((list) => list.filter((t) => t.id !== entry.toastId));
  }, []);
  const undoQuiet = useCallback(
    (key: string) => {
      const entry = deferred.current.get(key);
      if (!entry || !entry.d.cancel()) return false;
      settle(key);
      return true;
    },
    [settle],
  );
  const undo = useCallback(
    (key: string) => {
      if (undoQuiet(key)) push("Undone — nothing was sent or changed.", "info", false);
    },
    [undoQuiet, push],
  );
  const postRef = useRef<DataCtx["post"] | null>(null);
  /** Starts one deferred approval; returns its end time, or null if it was already waiting. */
  const startDeferred = useCallback(
    (key: string, label: string, url: string, body: Record<string, unknown>, toastId: number): number | null => {
      if (deferred.current.has(key)) return null;
      if (blockedByPreview(snapRef.current, url)) {
        push(PREVIEW_NOTE, "info", false);
        return null;
      }
      const send = (keepalive: boolean) => postRef.current!(url, body, { keepalive });
      const d = deferAction(() => send(false), {
        // Leaving the page inside the window: approve now, with a request that survives the page closing.
        now: () => send(true),
        onDone: () => settle(key),
        onError: (e) => {
          settle(key);
          // A conflict already showed its own toast (post); anything else says what failed.
          if (!(e as { conflict?: boolean }).conflict) push(`Couldn't finish “${label}”: ${(e as Error).message}`, "approval", false);
        },
      });
      deferred.current.set(key, { d, toastId });
      setPending((p) => ({ ...p, [key]: d.until }));
      return d.until;
    },
    [settle, push],
  );
  const approveLater = useCallback(
    (key: string, label: string, url: string, body: Record<string, unknown>) => {
      const toastId = ++toastSeq.current;
      const until = startDeferred(key, label, url, body, toastId);
      if (until === null) return;
      setToasts((list) => [...list, { id: toastId, text: label, until, kind: "verified" as ToastKind, live: false, sticky: true, action: { label: "Undo", onClick: () => undo(key) } }].slice(-TOAST_MAX));
    },
    [startDeferred, undo],
  );
  const approveManyLater = useCallback(
    (items: { key: string; label: string; url: string; body: Record<string, unknown> }[], label: string) => {
      const toastId = ++toastSeq.current;
      const keys: string[] = [];
      let until = 0;
      for (const it of items) {
        const u = startDeferred(it.key, it.label, it.url, it.body, toastId);
        if (u === null) continue;
        keys.push(it.key);
        until = Math.max(until, u);
      }
      if (!keys.length) return;
      const undoAll = () => {
        const n = keys.filter((k) => undoQuiet(k)).length;
        if (n) push(`Undone — ${n === 1 ? "nothing was" : `none of the ${n} were`} sent or changed.`, "info", false);
      };
      setToasts((list) => [...list, { id: toastId, text: label, until, kind: "verified" as ToastKind, live: false, sticky: true, action: { label: "Undo all", onClick: undoAll } }].slice(-TOAST_MAX));
    },
    [startDeferred, undoQuiet, push],
  );

  const refresh = useCallback(async () => {
    // Sign-in pages (real login) have no data to show.
    if (typeof window !== "undefined" && /^\/(login|auth)(\/|$)/.test(location.pathname)) return;
    try {
      // The first load usually comes from the request the HTML already started (statePrefetch.ts).
      const viewer = currentViewer();
      if (viewer !== lastViewer.current) {
        // Another person: their own event list — not "new activity" to toast about.
        lastViewer.current = viewer;
        lastEventId.current = null;
        lastText.current = null;
      }
      let text = await takePrefetchedState(viewer);
      if (text === null) {
        const res = await fetch(stateUrl(viewer), { cache: "no-store" });
        // Real login: the session ended → sign in again, then come back here.
        if (res.status === 401) {
          const to = new URL("/login", location.origin);
          to.searchParams.set("next", location.pathname + location.search);
          location.assign(to); // a full load, so the page starts with fresh session cookies
          return;
        }
        if (!res.ok) throw new Error((await res.json()).error ?? res.statusText);
        text = await res.text();
      }
      // Unchanged (polling): keep the same snapshot object, so nothing re-renders and per-snapshot caches stay warm.
      if (text === lastText.current) {
        setError(null);
        return;
      }
      lastText.current = text;
      const next = JSON.parse(text) as Snapshot;
      // Polling mode: detect writes from other tabs by looking at the newest event.
      const newest = next.events[0];
      if (lastEventId.current && newest && newest.id !== lastEventId.current) {
        // Everything new since the last refresh, from other tabs; people's decisions before agent runs.
        const seen = next.events.findIndex((e) => e.id === lastEventId.current);
        const fresh = next.events.slice(0, seen < 0 ? 1 : seen).filter((e) => e.source !== TAB_ID && !e.action.endsWith("_by_plan_change") && e.action !== "quiz.reflection_added" && !(e.actor === AUTOPILOT_ACTOR && e.action === "nudge.sent_simulated"));
        // HR and managers get ONE Autopilot summary per run (the approval queue's toast), not one toast per approval.
        const role = next.employees.find((x) => x.id === viewer)?.role;
        const toastable = role === "joiner" || role === undefined ? fresh : fresh.filter((e) => !autopilotSummarised(e.action));
        const picked = [...toastable.filter((e) => e.action !== "agents.run"), ...toastable.filter((e) => e.action === "agents.run")].slice(0, TOAST_MAX).reverse();
        for (const ev of picked) push(describeEvent(ev, next), toastKind(ev), true);
      }
      lastEventId.current = newest?.id ?? null;
      // A transition: React renders the new data in small slices, so the page stays responsive while it updates.
      startTransition(() => setSnap(next));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [push]);

  const scheduleRefresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(refresh, 120);
  }, [refresh]);

  // First load: straight away on a dashboard; on the landing page (and /verify, /demo) when the browser is idle.
  const loaded = snap !== null;
  useEffect(() => {
    if (loaded) return;
    if (quiet) {
      const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(() => void refresh(), { timeout: 3000 }) : null;
      const t = idle === null ? setTimeout(refresh, 1500) : null;
      return () => {
        if (idle !== null) cancelIdleCallback(idle);
        if (t) clearTimeout(t);
      };
    }
    const id = setTimeout(refresh, 0);
    return () => clearTimeout(id);
  }, [refresh, quiet, loaded]);

  const mode = quiet ? undefined : snap?.mode;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const polling = !!mode && (mode !== "supabase" || !url || !key);
  const sync: DataCtx["sync"] = polling ? "polling" : realtime;

  useEffect(() => {
    if (!mode) return;
    if (polling || !url || !key) {
      const id = setInterval(refresh, 2000);
      return () => clearInterval(id);
    }
    let gone = false;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    // The live connection (and its ~240 KB client) starts once the page is idle; on subscribe it refetches anyway.
    const cancelIdle = whenIdle(() => void realtimeClient(url, key).then((c) => {
      if (gone) return;
      client = c;
      let ch = c.channel("pravah-onboard");
      for (const table of REALTIME_TABLES) {
        ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, () => scheduleRefresh());
      }
      channel = ch.subscribe((status) => {
        setRealtime(status === "SUBSCRIBED" ? "realtime" : "connecting");
        if (status === "SUBSCRIBED") scheduleRefresh();
      });
    }), 3000);
    return () => {
      gone = true;
      cancelIdle();
      if (client && channel) void client.removeChannel(channel);
    };
  }, [mode, polling, url, key, refresh, scheduleRefresh]);

  const post = useCallback(
    async <T,>(url: string, body: Record<string, unknown>, init?: { keepalive?: boolean; read?: boolean }): Promise<T> => {
      // Previewing another date: write actions are off (the server says the same, with 409).
      if (blockedByPreview(snapRef.current, url, init?.read)) {
        push(PREVIEW_NOTE, "info", false);
        throw Object.assign(new Error(PREVIEW_NOTE), { preview: true });
      }
      // keepalive: the browser finishes the request even if the page closes (used when leaving during an undo window).
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, source: TAB_ID }), keepalive: init?.keepalive });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409 && json.conflict) {
        // Someone else changed this row first: nothing was written. Refetch now and say so.
        push(String(json.error), "approval", true);
        await refresh();
        throw Object.assign(new Error(json.error), { conflict: true });
      }
      if (!res.ok) throw new Error(json.error ?? (json.issues ? json.issues.join("; ") : res.statusText));
      if (!init?.read) scheduleRefresh(); // don't wait for the Realtime echo to show our own change
      return json.result as T;
    },
    [scheduleRefresh, refresh, push],
  );

  useEffect(() => {
    postRef.current = post;
  }, [post]);

  // Approvals waiting out their undo window are committed at once when the page is closed or hidden — never lost.
  useEffect(
    () =>
      onPageLeave(window, document, () => {
        for (const { d } of deferred.current.values()) d.flush();
      }),
    [],
  );

  const ensureViewer = useCallback(() => {
    if (lastViewer.current !== null && currentViewer() !== lastViewer.current) void refresh();
  }, [refresh]);

  const value = useMemo(() => ({ snap, error, toasts, notify, approveLater, approveManyLater, undo, pending, dismiss, sync, refresh, ensureViewer, post }), [snap, error, toasts, notify, approveLater, approveManyLater, undo, pending, dismiss, sync, refresh, ensureViewer, post]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useData outside DataProvider");
  return ctx;
}

export function describeEvent(e: AppEvent, snap: Snapshot): string {
  const who = e.actor === AUTOPILOT_ACTOR ? AUTOPILOT_NAME : (snap.employees.find((p) => p.id === e.actor)?.name ?? e.actor);
  const after = (e.after ?? {}) as Record<string, unknown>;
  const whom = snap.employees.find((p) => p.id === after.employee_id)?.name;
  switch (e.action) {
    case "task.status_changed":
      return `${who} marked “${after.title}”${whom && whom !== who ? ` for ${whom}` : ""} ${String(after.status).replace(/_/g, " ")}${after.status === "completed" && !after.verified_by && after.verified_by !== undefined ? " (self-reported)" : ""}`;
    case "feedback.added":
      return `${who} added ${String(after.kind).replace("_", " ")}${whom && whom !== who ? ` for ${whom}` : ""}`;
    case "clock.moved":
      return `${who} moved the simulated date to ${formatDate(String(after.today))}`;
    case "seed":
      return "Demo data loaded";
    case "agents.run": {
      const n = Number(after.created ?? 0);
      return `Agents ran${n ? ` — ${n} new proposal${n === 1 ? "" : "s"} to review` : " — nothing new"}`;
    }
    case "meeting.postpone_requested":
      return `${who} asked to move ${whom ? `${whom.split(" ")[0]}'s ` : ""}“${String(after.title)}” — the Follow-up agent is drafting the notices`;
    case "meeting.rescheduled":
      return `${who} approved moving ${whom ? `${whom.split(" ")[0]}'s ` : ""}“${String(after.title)}” — ${Number(after.notices ?? 0)} notices (demo — not really sent)`;
    case "meeting.notice_sent_simulated":
      return `Notice to ${String(after.to_name ?? "an attendee")}: ${String(after.subject ?? "meeting moved")} (demo — not really sent)`;
    case "meeting.done":
      return `${who} marked ${whom ? `${whom.split(" ")[0]}'s ` : ""}“${String(after.title)}” done`;
    case "nudge.sent_simulated":
      return `${who} approved a message${whom ? ` about ${whom}` : ""} — sent (demo, not really sent)`;
    case "nudge.plan_change_approved":
      return `${who} approved a plan change${whom ? ` for ${whom}` : ""}`;
    case "nudge.dismissed":
      return `${who} dismissed an agent proposal`;
    case "nudge.auto_approved":
      return `Autopilot approved a low-risk reminder${whom ? ` about ${whom}` : ""} — sent (demo, not really sent)`;
    case "nudge.auto_approval_undone":
      return `${who} undid an Autopilot approval${whom ? ` about ${whom}` : ""} — back in the queue`;
    case "settings.autopilot_changed":
      return `${who} switched Autopilot ${after.on ? "on" : "off"}`;
    case "joiner.added":
      return `${who} added ${String(after.name)} (${String(after.template)}, ${String(after.tasks)} tasks)`;
    case "joiner.removed":
      return `${who} removed demo joiner ${String(after.name)}`;
    case "nudge.edited":
      return `${who} edited an agent draft`;
    case "task.material_opened":
      return `${who} opened ${String(after.doc_title)}${after.status === "in_progress" ? ` — “${after.title}” is in progress` : ""}`;
    case "quiz.attempted":
      return after.passed
        ? `${who} passed the ${String(after.check)} (${after.score}/${after.total}) — Verified`
        : `${who} didn't pass the ${String(after.check)} yet (${after.score}/${after.total})${after.score !== undefined && !after.acknowledged && Number(after.score) / Number(after.total) >= 0.8 ? " — acknowledgement missing" : ""}`;
    case "quiz.reflection_added":
      return `${who} added a reflection after a knowledge check`;
    case "task.verification_requested":
      return `${who} marked “${after.title}” done — waiting for confirmation`;
    case "task.verified":
      return `${who} confirmed “${after.title}”${whom && whom !== who ? ` for ${whom}` : ""} — Verified`;
    case "task.verification_rejected":
      return `${who} sent “${after.title}”${whom && whom !== who ? ` back to ${whom.split(" ")[0]}` : " back"} — not confirmed yet`;
    case "task.discussed":
      return `${who} discussed “${after.title}”${whom ? ` with ${whom.split(" ")[0]}` : ""} in a 1:1`;
    case "task.discussed_undone":
      return `${who} un-ticked a 1:1 discussion`;
    case "anon.answered":
      return `${who} answered an anonymous question — now in the FAQ`;
    case "anon.hidden":
      return `${who} hid an anonymous question`;
    case "anon.restored":
      return `${who} restored an anonymous question`;
    case "anon.spam":
      return `${who} marked an anonymous question as spam (held, never public)`;
    case "pulse.given":
      return `${who} gave this week's pulse`;
    case "scenario.approved":
      return `${who} approved a scenario question`;
    case "scenario.rejected":
      return `${who} rejected a scenario question — joiners won't see it`;
    case "scenario.edited":
      return `${who} edited a scenario question`;
    default:
      return `${who}: ${e.action.replace(/[._]/g, " ")}`;
  }
}
