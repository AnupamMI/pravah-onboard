"use client";
// Morning brief (every role: an email-style preview with "Send to me (demo)") and skip-level talking points (the
// skip-level manager and HR; the joiner sees only "Your skip-level conversation is being prepared").
import { Mail, MessagesSquare, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import type { Brief } from "@/lib/briefs";
import { formatDate } from "@/lib/dates";
import type { Employee, Snapshot } from "@/lib/types";
import { Empty, Modal, Section, Skeleton, Tag } from "./ui";

type Saved = { id: string; content: Brief; source: "llm" | "rules"; reason: string | null; on_date: string };

/** "Written by the AI" or "AI offline / rules wording", with the reason. */
export function SourceTag({ source, reason }: { source: "llm" | "rules" | "bank"; reason?: string | null }) {
  if (source === "llm") return <Tag tone="accent">Polished by the AI · checked</Tag>;
  // The AI ran but its output failed a check → the rules wording (the reason says why); anything else = AI offline.
  const failedCheck = !!reason && /^(Rules wording|Rules summary|Keyword grouping|New questions|Not summarised)/.test(reason);
  return <Tag>{failedCheck ? "Rules wording" : "AI offline"}</Tag>;
}

export function BriefBody({ b }: { b: Brief }) {
  return (
    <div className="space-y-3 text-[14px] leading-5">
      <p>{b.greeting}</p>
      {b.sections.map((s) => (
        <div key={s.title}>
          <h4 className="font-semibold">{s.title}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {s.items.map((i, k) => (
              <li key={k}>{i}</li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-fg-2">{b.closing}</p>
    </div>
  );
}

/** The button + email-style preview. */
export function MorningBrief({ me }: { me: Employee }) {
  const { post, notify } = useData();
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState<Saved | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setErr(null);
    post<Saved>("/api/briefs", { actorId: me.id, action: "morning" })
      .then(setBrief)
      .catch((e) => setErr((e as Error).message));
  }, [post, me.id]);
  const send = async () => {
    setBusy(true);
    try {
      const r = await post<{ note: string }>("/api/briefs", { actorId: me.id, action: "send" });
      notify(`Morning brief “sent” to you — ${r.note}`, "info");
    } catch (e) {
      notify((e as Error).message, "info");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => (setOpen(true), brief || load())} data-morning-brief>
        <Mail className="h-4 w-4" aria-hidden /> Morning brief
      </button>
      {open && (
        <Modal title="Your morning brief" onClose={() => setOpen(false)}>
          {err ? (
            <p className="text-bad" role="alert">
              {err}
            </p>
          ) : !brief ? (
            <Skeleton rows={4} className="h-6" />
          ) : (
            <div className="space-y-3" data-brief-preview>
              <div className="rounded-[10px] border-2 border-edge bg-surface p-3 text-[14px]">
                <div>
                  <b>To:</b> {brief.content.to} <span className="meta">(Demo — not really sent)</span>
                </div>
                <div>
                  <b>Subject:</b> {brief.content.subject}
                </div>
              </div>
              <BriefBody b={brief.content} />
              <div className="flex flex-wrap items-center gap-2 border-t-[1.5px] border-line pt-3">
                <SourceTag source={brief.source} reason={brief.reason} />
                <span className="meta">Every name and number comes from the data, {formatDate(brief.on_date)}.</span>
                <button type="button" className="btn-primary btn-sm ml-auto" disabled={busy} onClick={() => void send()}>
                  <Send className="h-4 w-4" aria-hidden /> Send to me (demo)
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

type SkipRow = { id: string; name: string; designation: string; manager: string | null; skipLevel: string | null; due: string | null; status: string | null; prepared: boolean };

/** Skip-level manager / HR: their joiners' Day-45 conversations, and the one-page brief on demand. Renders nothing when there are none. */
export function SkipLevelSection({ snap, me, hideEmpty = false }: { snap: Snapshot; me: Employee; hideEmpty?: boolean }) {
  const { post } = useData();
  const [rows, setRows] = useState<SkipRow[] | null>(null);
  const [open, setOpen] = useState<{ row: SkipRow; brief: Saved | null; err?: string } | null>(null);
  useEffect(() => {
    let live = true;
    post<{ joiners: SkipRow[] }>("/api/briefs", { actorId: me.id, action: "skip_list" }, { read: true })
      .then((r) => live && setRows(r.joiners))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [post, me.id, snap.stamp]);
  const prepare = (row: SkipRow, refresh = false) => {
    setOpen({ row, brief: null });
    post<Saved>("/api/briefs", { actorId: me.id, action: refresh ? "skip_refresh" : "skip_points", joinerId: row.id })
      .then((brief) => (setOpen({ row, brief }), setRows((rs) => rs?.map((r) => (r.id === row.id ? { ...r, prepared: true } : r)) ?? rs)))
      .catch((e) => setOpen({ row, brief: null, err: (e as Error).message }));
  };
  if (hideEmpty && rows && !rows.length) return null;
  return (
    <Section title="Skip-level conversations" subtitle="Day-45 talking points for the skip-level manager" icon={MessagesSquare}>
      {!rows ? (
        <Skeleton rows={2} />
      ) : !rows.length ? (
        <Empty title="No skip-level conversations for you" />
      ) : (
        <ul className="divide-y-[1.5px] divide-line" data-skip-list>
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <b className="font-semibold">{r.name}</b> <span className="meta">· {r.designation} · manager {r.manager ?? "—"}{me.role === "hr" && r.skipLevel ? ` · skip-level ${r.skipLevel}` : ""}{r.due ? ` · Day 45: ${formatDate(r.due)}` : ""}</span>
              </span>
              {r.prepared && <Tag tone="ok">Prepared</Tag>}
              <button type="button" className="btn btn-sm" onClick={() => prepare(r)}>
                <Sparkles className="h-4 w-4" aria-hidden /> {r.prepared ? "Open talking points" : "Prepare talking points"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="meta mt-2">Only the skip-level manager and HR see these. The joiner sees “Your skip-level conversation is being prepared”.</p>
      {open && (
        <Modal title={`Skip-level talking points: ${open.row.name}`} onClose={() => setOpen(null)}>
          {open.err ? (
            <p className="text-bad" role="alert">
              {open.err}
            </p>
          ) : !open.brief ? (
            <Skeleton rows={5} className="h-6" />
          ) : (
            <div className="space-y-3" data-skip-brief>
              <p className="font-semibold">{open.brief.content.subject}</p>
              <BriefBody b={open.brief.content} />
              <div className="flex flex-wrap items-center gap-2 border-t-[1.5px] border-line pt-3">
                <SourceTag source={open.brief.source} reason={open.brief.reason} />
                <button type="button" className="btn btn-sm ml-auto" onClick={() => prepare(open.row, true)}>
                  Rebuild from today&apos;s data
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </Section>
  );
}

/** The joiner's line, shown once the talking points exist. */
export function SkipLevelNote({ me }: { me: Employee }) {
  const { post } = useData();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    post<{ note: string | null }>("/api/briefs", { actorId: me.id, action: "skip_status" }, { read: true })
      .then((r) => live && setNote(r.note))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [post, me.id]);
  if (!note) return null;
  return (
    <p className="card flex items-center gap-2 py-3 text-[14px]" data-skip-note>
      <MessagesSquare className="h-4 w-4 text-accent-text" aria-hidden /> {note}.
    </p>
  );
}
