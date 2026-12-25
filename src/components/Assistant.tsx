"use client";
// "Ask Pravah": floating button + drawer. Questions go to /api/assistant, which resolves the person on the
// server and only lets the model use that role's tools. Every answer shows what was checked, its sources,
// and whether it came from the LLM or the rules-based fallback ("AI offline").
import { BookOpen, Check, EyeOff, Loader2, Send, ShieldAlert, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AssistantReply } from "@/lib/assistant/offline";
import { useData } from "@/lib/client/data";
import type { Employee, Role } from "@/lib/types";
import { AnonAskBox, FaqList } from "./AnonQuestions";
import { DocViewer } from "./shared";
import { Tip } from "./Tip";

export const SUGGESTED: Record<Role, string[]> = {
  joiner: ["What should I complete this week?", "When is my POSH training due?", "Who do I ask about payroll?"],
  buddy: ["What do I owe my joiner this week?", "What's overdue that I own?", "Who do I ask about payroll?"],
  manager: ["Who needs attention?", "What's overdue in my team?", "What do I owe my joiners this week?"],
  hr: ["Where are the onboarding bottlenecks?", "Which compliance tasks are overdue?", "Who needs attention?"],
};

const TOOL_LABEL: Record<string, string> = {
  get_my_tasks: "your tasks",
  get_my_journey: "your journey",
  get_team_status: "team status",
  get_overdue: "overdue work",
  get_health: "health score",
  get_bottlenecks: "bottlenecks",
  search_docs: "company documents",
};

type Msg = { from: "you"; text: string } | { from: "assistant"; reply: AssistantReply } | { from: "error"; text: string };
type Status = { provider: string; model: string | null; available: boolean; reason: string | null };

export function AssistantButton({ me }: { me: Employee }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tip content={<b>Ask Pravah</b>} side="left">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Ask Pravah — open the onboarding assistant"
          className="fixed right-4 bottom-4 z-40 grid h-14 w-14 place-items-center rounded-full border-2 border-edge bg-accent text-accent-fg transition-[transform,box-shadow] duration-100 hover:-translate-x-px hover:-translate-y-px hover:shadow-[5px_5px_0_var(--shadow-ink)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none sm:right-6 sm:bottom-6"
          style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}
        >
          <Sparkles className="h-6 w-6" aria-hidden />
        </button>
      </Tip>
      {/* Kept mounted while open so the conversation survives closing and reopening within the page. */}
      <Drawer me={me} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Drawer({ me, open, onClose }: { me: Employee; open: boolean; onClose: () => void }) {
  const { snap } = useData();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  // Joiners get a second mode: "Ask anonymously" (no name attached; see AnonQuestions).
  const [mode, setMode] = useState<"ask" | "anon">("ask");
  const anon = mode === "anon" && me.role === "joiner";
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    if (mode === "ask") inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !docId && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, docId, mode]);

  useEffect(() => {
    if (!open || status) return;
    fetch("/api/assistant")
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setStatus({ provider: "?", model: null, available: false, reason: "Couldn't reach the assistant" }));
  }, [open, status]);

  // Block body on purpose: newer browsers return a Promise from scrollIntoView, which must not be the effect's cleanup.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy]);

  // Starting over when the person changes (role switcher): another person, another conversation.
  const [owner, setOwner] = useState(me.id);
  if (owner !== me.id) {
    setOwner(me.id);
    setMsgs([]);
  }

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const history = msgs.flatMap((m): { role: "user" | "assistant"; content: string }[] =>
      m.from === "you" ? [{ role: "user", content: m.text }] : m.from === "assistant" ? [{ role: "assistant", content: m.reply.answer }] : [],
    );
    setMsgs((m) => [...m, { from: "you", text: question }]);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actorId: me.id, question, history }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setMsgs((m) => [...m, { from: "assistant", reply: json.result as AssistantReply }]);
    } catch (e) {
      setMsgs((m) => [...m, { from: "error", text: `Couldn't get an answer: ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  if (!open) return null;
  const lastReply = [...msgs].reverse().find((m) => m.from === "assistant") as { reply: AssistantReply } | undefined;
  const offline = lastReply ? lastReply.reply.mode === "offline" : status ? !status.available : false;
  const roleLabel = { hr: "HR", manager: "Hiring manager", buddy: "Buddy", joiner: "New joiner" }[me.role];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/40" onClick={onClose} role="dialog" aria-modal="true" aria-label="Ask Pravah — onboarding assistant">
      <div className="flex h-full w-full max-w-md flex-col border-l-2 border-edge bg-surface" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b-2 border-edge px-5 py-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-bold">Ask Pravah</div>
            <div className="meta truncate">
              {anon ? "Anonymous · your name isn't attached to questions" : `As ${me.name} · ${roleLabel} · sees only what your role may see`}
            </div>
          </div>
          {status && (
            <Tip
              content={
                offline ? (
                  <span>
                    <b>AI offline</b>
                    <br />
                    {(lastReply?.reply.reason ?? status.reason) || "The LLM isn't available."} Answers come straight from the rules — same facts, plainer words.
                  </span>
                ) : (
                  <span>
                    <b>LLM: {status.provider}</b>
                    <br />
                    {status.model}. It only words the answer; numbers come from the rules via tools.
                  </span>
                )
              }
            >
              <button type="button" className={`chip shrink-0 ${offline ? "bg-warn-soft" : "bg-ok-soft"}`}>
                {offline ? (/daily limit/i.test((lastReply?.reply.reason ?? status?.reason) || "") ? "AI offline — daily limit" : "AI offline") : "AI on"}
              </button>
            </Tip>
          )}
          <button type="button" onClick={onClose} className="btn btn-sm min-w-10 px-1.5" aria-label="Close assistant">
            <X className="h-4 w-4" />
          </button>
        </div>

        {me.role === "joiner" && (
          <div className="flex gap-1.5 border-b-[1.5px] border-line px-5 py-2.5" role="tablist" aria-label="Assistant mode">
            <button type="button" role="tab" aria-selected={!anon} className={`btn btn-sm flex-1 ${!anon ? "bg-accent text-accent-fg" : ""}`} onClick={() => setMode("ask")}>
              <Sparkles className="h-4 w-4" aria-hidden /> Ask Pravah
            </button>
            <button type="button" role="tab" aria-selected={anon} className={`btn btn-sm flex-1 ${anon ? "bg-accent text-accent-fg" : ""}`} onClick={() => setMode("anon")}>
              <EyeOff className="h-4 w-4" aria-hidden /> Ask anonymously
            </button>
          </div>
        )}

        {anon && snap ? (
          <div className="flex-1 space-y-6 overflow-y-auto px-5 py-4">
            <AnonAskBox me={me} snap={snap} autoFocus />
            <FaqList snap={snap} />
          </div>
        ) : (
        <>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
          {msgs.length === 0 && (
            <div className="space-y-3 pt-2">
              <p className="text-fg-2">Ask about your tasks, deadlines, policies or who needs help. Answers use only data your role may see, and policy answers quote the document they came from.</p>
              <div className="label pt-2">Try</div>
              <div className="flex flex-col items-start gap-2">
                {SUGGESTED[me.role].map((q) => (
                  <button key={q} type="button" onClick={() => ask(q)} className="btn btn-sm bg-accent-soft py-1.5 text-left text-[14px]">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) =>
            m.from === "you" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] rounded-[12px] border-2 border-edge bg-accent px-3.5 py-2 text-accent-fg">
                {m.text}
              </div>
            ) : m.from === "error" ? (
              <div key={i} className="rounded-[12px] border-2 border-edge bg-bad-soft px-3.5 py-2" role="alert">
                {m.text}
              </div>
            ) : (
              <Answer key={i} reply={m.reply} onOpenDoc={setDocId} />
            ),
          )}
          {busy && (
            <div className="meta flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking your data…
            </div>
          )}
          <div ref={endRef} />
        </div>

        {msgs.length > 0 && (
          <div className="flex gap-2 overflow-x-auto px-5 pb-2">
            {SUGGESTED[me.role].map((q) => (
              <button key={q} type="button" disabled={busy} onClick={() => ask(q)} className="chip shrink-0 bg-accent-soft normal-case tracking-normal">
                {q}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex gap-2 border-t-2 border-edge px-5 pt-3 pb-5"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <label className="sr-only" htmlFor="ask-pravah">Your question</label>
          <input id="ask-pravah" ref={inputRef} className="input" placeholder="Ask a question…" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
          <button className="btn-primary px-3" aria-label="Send" disabled={!text.trim() || busy}>
            <Send className="h-4 w-4" />
          </button>
        </form>
        </>
        )}
      </div>
      {snap && <DocViewer doc={snap.documents.find((d) => d.id === docId) ?? null} onClose={() => setDocId(null)} />}
    </div>
  );
}

function Answer({ reply, onOpenDoc }: { reply: AssistantReply; onOpenDoc: (id: string) => void }) {
  const checked = [...new Map(reply.tools.map((t) => [t.name + t.ok, t])).values()];
  return (
    <div className="max-w-[95%] space-y-2 rounded-[12px] border-2 border-edge bg-raised px-3.5 py-3">
      {(reply.mode === "offline" || reply.cached) && (
        <div className="flex flex-wrap gap-1.5">
          {reply.mode === "offline" && <span className="chip bg-warn-soft">{/daily limit/i.test(reply.reason ?? "") ? "AI offline — daily limit" : "AI offline · rules-based answer"}</span>}
          {reply.cached && (
            <span className="chip bg-surface-2" title="Same question, same documents in the last 24 h — answered from the cache, no LLM call">
              cached
            </span>
          )}
        </div>
      )}
      <ChatText text={reply.answer} />
      {reply.citations.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t-[1.5px] border-line pt-2">
          <span className="label">Sources</span>
          {reply.citations.map((c) => (
            <button key={c.title} type="button" onClick={() => c.docId && onOpenDoc(c.docId)} className="chip bg-accent-soft normal-case tracking-normal">
              <BookOpen className="h-3 w-3" aria-hidden /> {c.title}
            </button>
          ))}
        </div>
      )}
      {checked.length > 0 && (
        <div className="meta flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Checked:</span>
          {checked.map((t) => (
            <span key={t.name + t.ok} className={`inline-flex items-center gap-0.5 ${t.ok ? "" : "font-semibold text-bad"}`} title={t.error}>
              {t.ok ? <Check className="h-3 w-3" aria-hidden /> : <ShieldAlert className="h-3 w-3" aria-hidden />}
              {TOOL_LABEL[t.name] ?? t.name}
              {t.denied && " (not allowed for your role)"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Minimal, safe renderer for model output: paragraphs, "- " / "1. " bullets, **bold**, *italic*. No HTML. */
function ChatText({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|(?<![*\w])[*_][^*_\n]+[*_](?![*\w]))/g).map((p, i) =>
      p.startsWith("**") ? <b key={i} className="font-semibold">{p.slice(2, -2)}</b> : /^[*_].+[*_]$/.test(p) ? <i key={i} className="text-fg-2">{p.slice(1, -1)}</i> : p,
    );
  return (
    <div className="space-y-1 text-[16px] leading-[24px]">
      {text.split("\n").map((raw, i) => {
        const l = raw.replace(/^#+\s*/, "").trimEnd();
        if (!l.trim()) return null;
        const indent = /^\s{2,}/.test(l);
        const bullet = /^\s*([-*•]|\d+\.)\s+/.exec(l);
        if (bullet) return <p key={i} className={`flex gap-2 ${indent ? "pl-5" : ""}`}><span aria-hidden className="text-accent-text">•</span><span>{inline(l.slice(bullet[0].length))}</span></p>;
        return <p key={i} className={indent ? "pl-5 text-fg-2" : ""}>{inline(l.trim())}</p>;
      })}
    </div>
  );
}
