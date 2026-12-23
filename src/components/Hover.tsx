"use client";
// Hover / focus card rendered in a portal with fixed positioning, so it is never clipped by a card's overflow.
// Works with mouse (hover), keyboard (focus) and touch (tap toggles).
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Pos = { x: number; top: number; bottom: number };

export function Hover({
  content,
  children,
  className = "",
  as: Tag = "span",
  width = 260,
  style,
  label,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  as?: "span" | "div";
  width?: number;
  style?: React.CSSProperties;
  label?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const show = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: r.left + r.width / 2, top: r.top, bottom: r.bottom });
  }, []);
  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [pos, hide]);

  return (
    <>
      <Tag
        ref={ref as never}
        className={className}
        style={style}
        aria-label={label}
        tabIndex={0}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={() => (pos ? hide() : show())}
      >
        {children}
      </Tag>
      {pos && <FloatingCard pos={pos} width={width}>{content}</FloatingCard>}
    </>
  );
}

function FloatingCard({ pos, width, children }: { pos: Pos; width: number; children: React.ReactNode }) {
  if (typeof document === "undefined") return null;
  const vw = window.innerWidth;
  const w = Math.min(width, vw - 16);
  const left = Math.max(8, Math.min(vw - w - 8, pos.x - w / 2));
  const below = pos.bottom + 180 < window.innerHeight || pos.top < 200;
  const style: React.CSSProperties = below ? { left, top: pos.bottom + 8, width: w } : { left, bottom: window.innerHeight - pos.top + 8, width: w };
  return createPortal(
    <div role="tooltip" style={style} className="pointer-events-none fixed z-[60] rounded-xl bg-surface p-3 text-xs text-fg-2 shadow-xl ring-1 ring-line-strong">
      {children}
    </div>,
    document.body,
  );
}

/** A small titled block for hover cards. */
export function HoverBody({ title, rows, children }: { title: string; rows?: [string, React.ReactNode][]; children?: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-sm font-semibold text-fg">{title}</div>
      {children}
      {rows && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-fg-3">{k}</dt>
              <dd className="text-fg-2">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
