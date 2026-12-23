"use client";
// Floating assistant button + drawer, scoped to the current role. Step 3: UI only (honestly labelled).
// Step 4 wires the send handler to /api/assistant with role-scoped tool calling.
import { Send, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Employee } from "@/lib/types";
import { Tip } from "./Tip";

export const SUGGESTED: Record<"joiner" | "manager" | "hr", string[]> = {
  joiner: ["What should I complete this week?", "When is my POSH training due?", "Who do I ask about payroll?"],
  manager: ["Who needs attention?", "What do I owe my joiners this week?", "Summarise Sneha's onboarding"],
  hr: ["Where are the onboarding bottlenecks?", "Which compliance tasks are overdue?", "What are joiners saying in surveys?"],
};

type Msg = { from: "you" | "assistant"; text: string };

export function AssistantButton({ me }: { me: Employee }) {
  const [open, setOpen] = useState(false);
  const role = me.role === "hr" ? "hr" : me.role === "manager" ? "manager" : "joiner";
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
      {open && <Drawer me={me} role={role} onClose={() => setOpen(false)} />}
    </>
  );
}

function Drawer({ me, role, onClose }: { me: Employee; role: "joiner" | "manager" | "hr"; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ask = (q: string) => {
    if (!q.trim()) return;
    setMsgs((m) => [
      ...m,
      { from: "you", text: q },
      { from: "assistant", text: "The assistant isn't connected yet — it arrives in the next build step, with tools that only read data you're allowed to see." },
    ]);
    setText("");
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/40" onClick={onClose} role="dialog" aria-modal="true" aria-label="Ask Pravah — onboarding assistant">
      <div className="flex h-full w-full max-w-md flex-col border-l-2 border-edge bg-surface" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b-2 border-edge px-5 py-4">
          <span className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-bold">Ask Pravah</div>
            <div className="meta truncate">
              Answering as {me.name} · {role === "hr" ? "HR" : role === "manager" ? "Hiring manager" : "New joiner"}
            </div>
          </div>
          <span className="chip bg-neutral-soft">Not connected</span>
          <button type="button" onClick={onClose} className="btn btn-sm px-1.5" aria-label="Close assistant">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-2">
          {msgs.length === 0 && (
            <div className="space-y-3 pt-6">
              <p className="text-fg-2">Ask about your tasks, deadlines, policies or who needs help. Answers will only use data your role is allowed to see. Try one of these:</p>
              <div className="flex flex-col items-start gap-2">
                {SUGGESTED[role].map((q) => (
                  <button key={q} type="button" onClick={() => ask(q)} className="btn btn-sm bg-accent-soft py-1.5 text-left text-[13px]">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`max-w-[85%] rounded-[12px] border-2 border-edge px-3.5 py-2 ${m.from === "you" ? "ml-auto bg-accent text-accent-fg" : "bg-raised text-fg"}`}>
              {m.text}
            </div>
          ))}
        </div>
        {msgs.length > 0 && (
          <div className="flex gap-2 overflow-x-auto px-5 pb-2">
            {SUGGESTED[role].map((q) => (
              <button key={q} type="button" onClick={() => ask(q)} className="chip shrink-0 bg-accent-soft normal-case tracking-normal">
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
          <input ref={inputRef} className="input" placeholder="Ask a question…" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
          <button className="btn-primary px-3" aria-label="Send" disabled={!text.trim()}>
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
