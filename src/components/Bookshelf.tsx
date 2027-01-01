"use client";
// "What's inside" as a bookshelf: the 12 items stand as books (spine = title + icon, in a colour from the item's
// illustration). Idle: a very slow sway. Hover / focus: the book tilts and slides out. Click or Enter: the book is
// pulled out and turned to face you, then its cover swings open on the hinge — left page the illustration, right page
// the longer description and "Try it →". × / Esc / a click outside closes it in reverse, and focus goes back to the
// book. Plain CSS 3D (perspective, rotateY, translateZ) and the Web Animations API — no 3D library. The feel (the box
// of faces seen from a little above, the lift on hover, the hinge swing) follows the shelf in the author's own
// "ignition" repo; the code is new.
// Below 768px: a row of covers to swipe (scroll-snap); a tap opens the same book. With prefers-reduced-motion the
// page shows the card grid instead (CSS, src/app/page.tsx), so none of this moves for those readers.
import { ArrowRight, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BOOKS, bookLabel, CORE_COUNT, nextBook, SHELF_CLOSED, shelfReducer, trapFocus, type Book } from "@/lib/bookshelf";
import { MORE_LABEL } from "@/lib/landingCopy";
import { INSIDE_ICON } from "./insideIcons";

const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
const EASE_HINGE = "cubic-bezier(.45,.05,.25,1)";
/** How far a shelf book is turned when it leaves the shelf: its spine faces you, so it starts edge-on. */
const SPINE_TURN = 82;

export function Bookshelf() {
  const [state, dispatch] = useReducer(shelfReducer, SHELF_CLOSED);
  const [source, setSource] = useState<{ el: HTMLElement; spine: boolean } | null>(null);

  const open = (key: Book["key"], el: HTMLElement, spine: boolean) => {
    setSource({ el, spine });
    dispatch({ type: "open", key });
  };
  // Closed: focus goes back to the book (or cover) it came from.
  useEffect(() => {
    if (state.phase === "closed" && state.returnTo) source?.el.focus({ preventScroll: true });
  }, [state.phase, state.returnTo, source]);

  /** Arrow keys / Home / End across the books in this row (read from the row itself when the key is pressed). */
  const arrows = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const els = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    const n = nextBook(Math.max(0, i), e.key, els.length);
    if (n === null || i < 0) return;
    e.preventDefault();
    els[n].focus();
    els[n].scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const book = BOOKS.find((b) => b.key === state.open) ?? null;
  return (
    <div className="bookshelf mt-4 motion-reduce:hidden" data-bookshelf>
      {/* Desktop and tablet: the shelf. */}
      <div className="shelf-stage">
        <ul className="shelf-row" aria-label={`What's inside: ${BOOKS.length} books, the core ${CORE_COUNT} first, then more — arrow keys move between them`} onKeyDown={arrows}>
          {BOOKS.map((b, i) => {
            const Icon = INSIDE_ICON[b.key];
            return (
              <Fragment key={b.key}>
                {/* The rest of the books stand after a bookend, under "More" (arrow keys skip it: it has no button). */}
                {i === CORE_COUNT && (
                  <li className="shelf-divider" data-shelf-more>
                    <span className="shelf-more-label">{MORE_LABEL}</span>
                    <span className="shelf-bookend" aria-hidden />
                  </li>
                )}
              <li className="shelf-slot" style={{ "--i": i } as React.CSSProperties}>
                <button
                  type="button"
                  className="shelf-book"
                  aria-label={bookLabel(b)}
                  aria-haspopup="dialog"
                  data-book={b.key}
                  data-open={state.open === b.key || undefined}
                  onClick={(e) => open(b.key, e.currentTarget, true)}
                  style={{ "--spine": b.spine.bg, "--spine-text": b.spine.text, "--h": b.height } as React.CSSProperties}
                >
                  <span className="shelf-body">
                    <span className="shelf-spine">
                      <span className="shelf-icon" aria-hidden>
                        <Icon className="h-4 w-4" strokeWidth={2.2} />
                      </span>
                      <span className="shelf-title">{b.title}</span>
                    </span>
                    <span className="shelf-side" aria-hidden />
                    <span className="shelf-top" aria-hidden />
                  </span>
                </button>
              </li>
              </Fragment>
            );
          })}
        </ul>
        <div className="shelf-plank" aria-hidden />
      </div>

      {/* Phones: the covers in a row to swipe. */}
      <ul className="shelf-carousel" aria-label={`What's inside: ${BOOKS.length} books, the core ${CORE_COUNT} first, then more — swipe or use the arrow keys`} onKeyDown={arrows}>
        {BOOKS.map((b, i) => {
          const Icon = INSIDE_ICON[b.key];
          return (
            <Fragment key={b.key}>
              {i === CORE_COUNT && (
                <li className="shelf-cover-divider" data-cover-more>
                  <span>{MORE_LABEL}</span>
                </li>
              )}
            <li className="shelf-cover-slot">
              <button
                type="button"
                className="shelf-cover-card"
                aria-label={bookLabel(b)}
                aria-haspopup="dialog"
                data-cover={b.key}
                onClick={(e) => open(b.key, e.currentTarget, false)}
                style={{ "--spine": b.spine.bg, "--spine-text": b.spine.text } as React.CSSProperties}
              >
                <span className="shelf-icon" aria-hidden>
                  <Icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <span className="mt-auto block text-[18px] leading-[23px] font-bold">{b.title}</span>
                <span className="mt-1 block text-[14px] leading-[19px] opacity-90">{b.body}</span>
              </button>
            </li>
            </Fragment>
          );
        })}
      </ul>

      {book && state.phase !== "closed" && (
        <OpenBook
          book={book}
          phase={state.phase}
          source={source}
          onOpened={() => dispatch({ type: "opened" })}
          onClose={() => dispatch({ type: "close" })}
          onClosed={() => dispatch({ type: "closed" })}
        />
      )}
    </div>
  );
}

type OpenProps = { book: Book; phase: "opening" | "open" | "closing"; source: { el: HTMLElement; spine: boolean } | null; onOpened: () => void; onClose: () => void; onClosed: () => void };

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function OpenBook({ book, phase, source, onOpened, onClose, onClosed }: OpenProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const volume = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const titleId = `book-${book.key}-title`;
  const Icon = INSIDE_ICON[book.key];
  const running = useRef<Animation[]>([]);

  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wide = () => window.matchMedia("(min-width: 640px)").matches;

  /** From the closed book on screen back to the one on the shelf (or the cover in the row). */
  const flyFrom = useCallback(() => {
    const v = volume.current;
    const c = cover.current;
    if (!v || !c || !source) return "none";
    const to = c.getBoundingClientRect();
    const from = source.el.getBoundingClientRect();
    const s = from.height / to.height;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    // Turn around the closed book's middle (the cover), not the whole spread's.
    const vr = v.getBoundingClientRect();
    v.style.transformOrigin = `${to.left - vr.left + to.width / 2}px ${to.top - vr.top + to.height / 2}px`;
    return `translate(${dx}px, ${dy}px) scale(${s}) rotateY(${source.spine ? SPINE_TURN : 0}deg)`;
  }, [source]);

  // Opening: pull out and turn to face you, then the cover swings open on its hinge, then the words rise.
  useIsoLayoutEffect(() => {
    if (phase !== "opening") return;
    closeBtn.current?.focus({ preventScroll: true });
    const v = volume.current!;
    const c = cover.current!;
    const lines = [...(dialog.current?.querySelectorAll<HTMLElement>("[data-rise]") ?? [])];
    const swing = -180;
    if (reduced()) {
      c.style.transform = `rotateY(${swing}deg)`;
      if (!wide()) c.style.opacity = "0";
      onOpened();
      return;
    }
    let live = true;
    const run = (a: Animation) => (running.current.push(a), a);
    (async () => {
      run(backdrop.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "linear", fill: "both" }));
      await run(v.animate([{ transform: flyFrom() }, { transform: "none" }], { duration: 560, easing: EASE_OUT, fill: "both" })).finished;
      if (!live) return;
      const frames: Keyframe[] = wide() ? [{ transform: "rotateY(0deg)" }, { transform: `rotateY(${swing}deg)` }] : [{ transform: "rotateY(0deg)", opacity: 1 }, { transform: `rotateY(${swing}deg)`, opacity: 0 }];
      await run(c.animate(frames, { duration: 520, easing: EASE_HINGE, fill: "forwards" })).finished;
      if (!live) return;
      lines.forEach((el, n) => run(el.animate([{ transform: "translateY(10px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 380, delay: n * 60, easing: EASE_OUT, fill: "backwards" })));
      onOpened();
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [phase]);

  // Closing: the cover shuts, the book goes back to its place, the room comes back.
  useEffect(() => {
    if (phase !== "closing") return;
    const c = cover.current;
    const v = volume.current;
    if (reduced() || !c || !v) return void onClosed();
    let live = true;
    (async () => {
      const from = getComputedStyle(c).transform;
      running.current.forEach((a) => a.cancel());
      running.current = [];
      await c.animate([{ transform: from === "none" ? "rotateY(-180deg)" : from, opacity: wide() ? 1 : 0 }, { transform: "rotateY(0deg)", opacity: 1 }], { duration: 380, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" }).finished;
      if (!live) return;
      backdrop.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 120, easing: "linear", fill: "forwards" });
      await v.animate([{ transform: "none" }, { transform: flyFrom() }], { duration: 420, easing: "cubic-bezier(.55,0,.75,.4)", fill: "forwards" }).finished;
      if (live) onClosed();
    })().catch(() => onClosed());
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Esc closes; Tab stays inside; the page behind doesn't scroll.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialog.current) return;
      const els = [...dialog.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      const next = trapFocus(els.indexOf(document.activeElement as HTMLElement), els.length, e.shiftKey);
      if (next === null) return;
      e.preventDefault();
      els[next]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={dialog} className="book-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-phase={phase} data-book-open={book.key}>
      <div ref={backdrop} className="book-backdrop" onClick={onClose} aria-hidden />
      <button ref={closeBtn} type="button" className="btn book-close min-w-11 px-2" onClick={onClose} aria-label={`Close the book: ${book.title}`}>
        <X className="h-5 w-5" aria-hidden />
      </button>
      <div className="book-stage">
        <div ref={volume} className="book-volume" style={{ "--spine": book.spine.bg, "--spine-text": book.spine.text } as React.CSSProperties}>
          {/* Left half: kept clear for the cover, which swings over and becomes the left page (wide screens). */}
          <div className="book-page book-page-left" aria-hidden />
          {/* Right page: the words. */}
          <div className="book-page book-page-right">
            <div className="book-art-mobile">
              <Image src={book.art} alt={book.alt} width={400} height={400} sizes="160px" className="h-32 w-32 rounded-[10px] border-2 border-edge" />
            </div>
            <p className="label" data-rise>
              Pravah Onboard · What&apos;s inside
            </p>
            <h2 id={titleId} className="mt-2 font-display text-[26px] leading-[31px] font-bold" data-rise>
              {book.title}
            </h2>
            <p className="mt-3 text-[17px] leading-[1.55] text-fg-2" data-rise>
              {book.desc}
            </p>
            <div className="mt-auto pt-6" data-rise>
              <Link href={book.href} className="btn btn-primary min-h-11 px-5">
                Try it <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>
          {/* The cover: front = colour, icon and title; back = the illustration (the left page once open). */}
          <div ref={cover} className="book-cover">
            <div className="book-cover-front" aria-hidden>
              <span className="shelf-icon">
                <Icon className="h-6 w-6" strokeWidth={2.2} />
              </span>
              <span className="mt-auto block font-display text-[24px] leading-[29px] font-bold">{book.title}</span>
              <span className="mt-2 block text-[15px] opacity-90">{book.body}</span>
            </div>
            <div className="book-cover-back">
              <Image src={book.art} alt={book.alt} width={400} height={400} sizes="(min-width: 640px) 300px, 1px" className="h-auto w-[78%] max-w-[300px] rounded-[10px] border-2 border-edge" />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
