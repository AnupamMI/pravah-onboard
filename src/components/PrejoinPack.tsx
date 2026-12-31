"use client";
// The pre-joining pack (src/lib/server/prejoinPack.ts): HR and the joiner's manager see every draft with its status and
// who wrote it (AI or rules), and can edit, approve (= send, simulated, for the welcome email and the IT reminder) and
// regenerate. "Draft with AI" on each pre-joining task. The joiner sees their sent welcome email and their approved
// KRAs, and confirms the KRAs.
import { Bot, Check, FileText, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { plainOfflineReason } from "@/lib/offlineReason";
import { DEMO_NOT_SENT, DRAFT_META, kindForActivity, type AiDraft, type DraftKind } from "@/lib/prejoinPack";
import type { Employee, Snapshot, Task } from "@/lib/types";
import { Empty, Modal, Section, Skeleton } from "./ui";

const canManage = (viewer: Employee, joiner: Employee) => viewer.role === "hr" || (viewer.role === "manager" && joiner.manager_id === viewer.id);

type PackState = { drafts: AiDraft[]; canManage: boolean };

function usePack(joinerId: string, viewerId: string, stamp: string) {
  const { post } = useData();
  const [state, setState] = useState<{ key: string; pack: PackState | null; error: string | null } | null>(null);
  const key = `${joinerId}|${viewerId}|${stamp}`;
  const load = useCallback(
    () =>
      post<PackState>("/api/pack", { action: "list", actorId: viewerId, joinerId }, { read: true })
        .then((pack) => setState({ key, pack, error: null }))
        .catch((e) => setState({ key, pack: null, error: (e as Error).message })),
    [post, viewerId, joinerId, key],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { pack: state?.pack ?? null, error: state?.error ?? null, loading: state?.key !== key, reload: load };
}

const STATUS: Record<AiDraft["status"], { label: string; cls: string }> = {
  draft: { label: "Draft — needs a person", cls: "bg-warn-soft" },
  edited: { label: "Edited — needs approval", cls: "bg-warn-soft" },
  approved: { label: "Approved", cls: "bg-ok-soft" },
  sent: { label: `Sent · ${DEMO_NOT_SENT}`, cls: "bg-ok-soft" },
};

function WrittenBy({ d }: { d: AiDraft }) {
  if (d.generated_by === "llm")
    return (
      <span className="chip bg-accent-soft" title={d.model ? `Model: ${d.model}` : undefined}>
        <Sparkles className="h-3 w-3" aria-hidden /> AI-written
      </span>
    );
  return <span className="chip bg-neutral-soft">{d.seeded ? "Written by rules (demo seed)" : "Rules"}</span>;
}

function DraftCard({ d, viewer, joiner, onChanged, focus }: { d: AiDraft; viewer: Employee; joiner: Employee; onChanged: () => void; focus: boolean }) {
  const { post, notify } = useData();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(d.content);
  const [busy, setBusy] = useState<string | null>(null);
  const meta = DRAFT_META[d.kind];
  const run = async (what: string, body: Record<string, unknown>, done: string) => {
    setBusy(what);
    try {
      await post("/api/pack", { actorId: viewer.id, ...body });
      notify(done, "approval");
      setEditing(false);
      onChanged();
    } catch (e) {
      if (!(e as { conflict?: boolean }).conflict) notify((e as Error).message, "info");
    } finally {
      setBusy(null);
    }
  };
  const decided = d.status === "approved" || d.status === "sent";
  return (
    <li className={`rounded-[12px] border-2 border-edge bg-raised p-4 ${focus ? "shadow-[3px_3px_0_var(--accent)]" : ""}`} data-draft={d.kind} data-status={d.status} data-by={d.generated_by}>
      <div className="flex flex-wrap items-center gap-2">
        <FileText className="h-4 w-4 text-accent-text" aria-hidden />
        <h4 className="font-semibold">{meta.title}</h4>
        <span className="meta">to {meta.to}</span>
        <span className="ml-auto flex flex-wrap gap-1.5">
          <WrittenBy d={d} />
          <span className={`chip ${STATUS[d.status].cls}`}>{STATUS[d.status].label}</span>
        </span>
      </div>
      {editing ? (
        <textarea className="input mt-3 min-h-[220px] w-full resize-y font-mono text-[13px]" value={text} onChange={(e) => setText(e.target.value)} aria-label={`Edit the ${meta.title.toLowerCase()}`} />
      ) : (
        <pre className="mt-3 max-h-[320px] overflow-auto rounded-[8px] bg-surface-2 p-3 font-sans text-[14px] leading-[21px] whitespace-pre-wrap">{d.content}</pre>
      )}
      {d.data?.strategy && (
        <p className="mt-2 text-[13px] text-fg-2" data-strategy-line>
          {d.data.strategy.line}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
        {d.approved_by && <span>{d.approved_by === "agent:autopilot" ? "Sent by Autopilot" : `${d.status === "sent" ? "Sent" : "Approved"} ${d.approved_at ? formatDate(d.approved_at.slice(0, 10)) : ""}`}</span>}
        {d.kind === "kra" && d.status === "approved" && <span>{d.confirmed_by ? `· Confirmed by ${joiner.name.split(" ")[0]}` : `· Waiting for ${joiner.name.split(" ")[0]} to confirm`}</span>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {editing ? (
          <>
            <button type="button" className="btn btn-sm btn-primary" disabled={!!busy || text.trim().length < 10} onClick={() => run("save", { action: "edit", draftId: d.id, content: text }, "Saved — it still needs approval")}>
              Save
            </button>
            <button type="button" className="btn btn-sm" onClick={() => (setEditing(false), setText(d.content))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            {!decided && (
              <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => run("approve", { action: "approve", draftId: d.id }, meta.sends ? `Sent — ${DEMO_NOT_SENT}` : d.kind === "calls" ? "Booked on the calendars" : "Approved")}>
                <Check className="h-4 w-4" aria-hidden /> {meta.sends ? "Approve & send" : d.kind === "calls" ? "Approve & book" : "Approve"}
              </button>
            )}
            {d.status !== "sent" && d.kind !== "calls" && (
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => (setText(d.content), setEditing(true))}>
                <Pencil className="h-4 w-4" aria-hidden /> Edit
              </button>
            )}
            {d.status !== "sent" && (
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => run("regen", { action: "generate", joinerId: joiner.id, kind: d.kind }, "Rewritten — review it before approving")}>
                <RefreshCw className={`h-4 w-4 ${busy === "regen" ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden /> Regenerate
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** Every draft of a joiner's pack, for HR and their manager. */
export function PrejoinPackPanel({ snap, viewer, joiner, focus }: { snap: Snapshot; viewer: Employee; joiner: Employee; focus?: DraftKind | null }) {
  const { post, notify } = useData();
  const { pack, error, loading, reload } = usePack(joiner.id, viewer.id, `${snap.stamp ?? ""}`);
  const [busy, setBusy] = useState(false);
  const generateAll = async () => {
    setBusy(true);
    try {
      const r = await post<{ reason: string | null }>("/api/pack", { action: "generate", actorId: viewer.id, joinerId: joiner.id });
      notify(r?.reason ? `Pack drafted — rules wording where the AI was unavailable (${plainOfflineReason(r.reason)})` : "Pack drafted — review each item", "approval");
      await reload();
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  if (loading && !pack) return <Skeleton rows={3} className="h-28" />;
  if (error) return <p className="meta">{error}</p>;
  const drafts = pack?.drafts ?? [];
  return (
    <div className="space-y-4" data-prejoin-pack>
      <p className="text-fg-2">
        The agent drafts one item per pre-joining activity from {joiner.name.split(" ")[0]}&apos;s plan; nothing goes out until a person approves it (Autopilot may send only the welcome email). Sends are simulated: {DEMO_NOT_SENT}.
      </p>
      {drafts.length === 0 ? (
        <Empty title="No pack yet" action={<button type="button" className="btn btn-primary" disabled={busy} onClick={generateAll}><Bot className="h-4 w-4" aria-hidden /> Draft the pack with AI</button>}>
          The agent writes the welcome email, manager brief, success measures, KRAs, call slots and IT reminder.
        </Empty>
      ) : (
        <ul className="space-y-3">
          {drafts.map((d) => (
            <DraftCard key={`${d.id}|${d.updated_at}`} d={d} viewer={viewer} joiner={joiner} onChanged={reload} focus={focus === d.kind} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Manager's joiner card / HR's person panel: the pack in a modal. */
export function PrejoinPackButton({ snap, viewer, joiner, className = "" }: { snap: Snapshot; viewer: Employee; joiner: Employee; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!joiner.joining_date || !canManage(viewer, joiner)) return null;
  return (
    <>
      <button type="button" className={`btn ${className}`} onClick={() => setOpen(true)}>
        <FileText className="h-4 w-4" aria-hidden /> Pre-joining pack
      </button>
      {open && (
        <Modal title={`${joiner.name}'s pre-joining pack`} onClose={() => setOpen(false)}>
          <PrejoinPackPanel snap={snap} viewer={viewer} joiner={joiner} />
        </Modal>
      )}
    </>
  );
}

/** "Draft with AI" on a pre-joining task (HR and the joiner's manager): writes that item, then shows the pack. */
export function DraftWithAiButton({ snap, viewer, task }: { snap: Snapshot; viewer: Employee; task: Task }) {
  const { post, notify } = useData();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = kindForActivity(task.id.split("__")[1] ?? "");
  const joiner = snap.employees.find((e) => e.id === task.employee_id);
  if (!kind || !joiner || !canManage(viewer, joiner)) return null;
  const draft = async () => {
    setBusy(true);
    try {
      const r = await post<{ reason: string | null }>("/api/pack", { action: "generate", actorId: viewer.id, joinerId: joiner.id, kind });
      if (r?.reason) notify(`Rules wording: ${plainOfflineReason(r.reason)}`, "info");
      setOpen(true);
    } catch (e) {
      // Already sent: show the pack anyway.
      if (/already sent/i.test((e as Error).message)) setOpen(true);
      else notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={draft} data-draft-with-ai={kind}>
          <Sparkles className={`h-4 w-4 ${busy ? "animate-pulse motion-reduce:animate-none" : ""}`} aria-hidden /> {busy ? "Drafting…" : "Draft with AI"}
        </button>
        <button type="button" className="text-[14px] font-semibold text-accent-text underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
          See the pack
        </button>
      </div>
      {open && (
        <Modal title={`${joiner.name}'s pre-joining pack`} onClose={() => setOpen(false)}>
          <PrejoinPackPanel snap={snap} viewer={viewer} joiner={joiner} focus={kind} />
        </Modal>
      )}
    </>
  );
}

/** The joiner's page: their welcome email (once sent) and their KRAs (once the manager approved them) to confirm. */
export function MyPrejoinPack({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post, notify } = useData();
  const { pack, reload } = usePack(me.id, me.id, `${snap.stamp ?? ""}`);
  const [busy, setBusy] = useState(false);
  const welcome = pack?.drafts.find((d) => d.kind === "welcome_email");
  const kra = pack?.drafts.find((d) => d.kind === "kra");
  if (!welcome && !kra) return null;
  const confirm = async () => {
    setBusy(true);
    try {
      await post("/api/pack", { action: "confirm_kra", actorId: me.id, joinerId: me.id });
      notify("KRAs confirmed", "approval");
      await reload();
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="From your pre-joining pack" subtitle="Your welcome email and the KRAs you agreed with your manager." icon={FileText}>
      <div className="grid gap-4 md:grid-cols-2" data-my-pack>
        {welcome && (
          <details className="self-start rounded-[12px] border-2 border-edge bg-raised p-4" data-my-welcome>
            <summary className="cursor-pointer font-semibold">Your welcome email</summary>
            <pre className="mt-3 font-sans text-[14px] leading-[21px] whitespace-pre-wrap">{welcome.content}</pre>
            <p className="meta mt-2">{DEMO_NOT_SENT}.</p>
          </details>
        )}
        {kra && (
          <div className="rounded-[12px] border-2 border-edge bg-raised p-4" data-my-kra={kra.confirmed_by ? "confirmed" : "to_confirm"}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">Your KRAs</h3>
              <span className={`chip ${kra.confirmed_by ? "bg-ok-soft" : "bg-warn-soft"}`}>{kra.confirmed_by ? "Confirmed by you" : "Approved by your manager — confirm"}</span>
            </div>
            <pre className="mt-3 font-sans text-[14px] leading-[21px] whitespace-pre-wrap">{kra.content}</pre>
            {!kra.confirmed_by && (
              <button type="button" className="btn btn-sm btn-primary mt-3" disabled={busy} onClick={confirm}>
                <Check className="h-4 w-4" aria-hidden /> I agree — confirm my KRAs
              </button>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}
