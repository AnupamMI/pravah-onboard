"use client";
// "Ask Pravah" floating button. The drawer (./Assistant, with the anonymous-question box) loads on first open —
// or earlier: in idle time after the page has loaded, or when the pointer or focus reaches the button.
import { Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { whenIdle } from "@/lib/client/afterPaint";
import type { Employee } from "@/lib/types";
import { Tip } from "./Tip";

const load = () => import("./Assistant");
const warm = () => void load();
const Drawer = dynamic(() => load().then((m) => m.Drawer), { ssr: false });

export function AssistantButton({ me }: { me: Employee }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false); // mounted from the first open on, then kept (see below)
  useEffect(() => whenIdle(warm, 5000), []);
  return (
    <>
      <Tip content={<b>Ask Pravah</b>} side="left">
        <button
          type="button"
          onClick={() => {
            setOpened(true);
            setOpen(true);
          }}
          onPointerEnter={warm}
          onFocus={warm}
          aria-label="Ask Pravah — open the onboarding assistant"
          className="fixed right-4 bottom-4 z-40 grid h-14 w-14 place-items-center rounded-full border-2 border-edge bg-accent text-accent-fg transition-[transform,box-shadow] duration-100 hover:-translate-x-px hover:-translate-y-px hover:shadow-[5px_5px_0_var(--shadow-ink)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none sm:right-6 sm:bottom-6"
          style={{ boxShadow: "4px 4px 0 var(--shadow-ink)" }}
        >
          <Sparkles className="h-6 w-6" aria-hidden />
        </button>
      </Tip>
      {/* Kept mounted while open so the conversation survives closing and reopening within the page. */}
      {opened && <Drawer me={me} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
