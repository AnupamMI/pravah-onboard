"use client";
// Tooltips and popovers. Both are Radix primitives rendered in a PORTAL (z-index 50), so they always sit
// above charts, labels and card edges. Tooltips open on hover and keyboard focus, and on tap for touch.
import * as Popover from "@radix-ui/react-popover";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";
import { useState } from "react";
import { EXPLAIN, type ExplainKey } from "@/lib/explain";

/** Wrap ONE focusable element (button, a) — it becomes the trigger. */
export function Tip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger
        asChild
        onClick={(e) => {
          // Touch devices have no hover: a tap toggles the tooltip.
          if ((e.nativeEvent as PointerEvent).pointerType === "touch") setOpen((o) => !o);
        }}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={8} collisionPadding={12} className="tip-content">
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Bold title + 2–3 short lines, for tooltips. */
export function TipBody({ title, lines, children }: { title: string; lines?: (string | false | null | undefined)[]; children?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="font-semibold">{title}</div>
      {lines?.filter(Boolean).map((l) => (
        <div key={l as string} className="opacity-85">{l}</div>
      ))}
      {children}
    </div>
  );
}

/** Click-to-open popover anchored to its trigger; Esc and outside-click close it; focus moves inside. */
export function Pop({ trigger, children, label, align = "start" }: { trigger: React.ReactElement; children: React.ReactNode; label: string; align?: "start" | "center" | "end" }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild aria-label={label}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align={align} sideOffset={8} collisionPadding={12} className="pop-content" aria-label={label}>
          {children}
          <Popover.Arrow width={14} height={7} style={{ fill: "var(--edge)" }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The small ⓘ button: what it means · how it's calculated · what to do. */
export function InfoButton({ k, extra }: { k: ExplainKey; extra?: React.ReactNode }) {
  const e = EXPLAIN[k] as { title: string; what: string; how: string; todo?: string };
  return (
    <Pop
      label={`What is ${e.title}?`}
      trigger={
        <button type="button" className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-full text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg">
          <Info className="h-4 w-4" aria-hidden />
        </button>
      }
    >
      <div className="space-y-2.5">
        <div className="font-display text-base font-bold">{e.title}</div>
        <Row label="What it means">{e.what}</Row>
        <Row label="How it's calculated">{e.how}</Row>
        {e.todo && <Row label="What to do">{e.todo}</Row>}
        {extra}
      </div>
    </Pop>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <p className="mt-0.5 text-fg-2">{children}</p>
    </div>
  );
}
