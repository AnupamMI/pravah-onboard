// One popover open at a time, for a group of inspectable things (the AI Control Room's core and agent nodes).
// Pure and tested: the timers are injected. Hover opens after a short delay and closes after a slightly longer one,
// so sweeping the mouse across the panel doesn't flash several cards, and crossing the gap from a node into its
// own popover doesn't close it (the popover is part of the node's hover area; the close delay bridges the gap).
// Focus and taps act at once. Opening one always closes the other — there is only one `open` id.

export const OPEN_DELAY = 150;
export const CLOSE_DELAY = 200;

type Timer = unknown;
export interface Clock {
  set(fn: () => void, ms: number): Timer;
  clear(t: Timer): void;
}

export interface PopoverGroup {
  /** The open popover's id, or null. */
  readonly open: string | null;
  hoverEnter(id: string): void;
  hoverLeave(id: string): void;
  focus(id: string): void;
  /** Focus left the node and its popover. */
  blur(id: string): void;
  /** A tap / click with a finger: the first tap opens; returns true if it was already open (so the link may navigate). */
  tap(id: string): boolean;
  /** Pointer down outside every node, or Esc. */
  close(): void;
  subscribe(fn: (open: string | null) => void): () => void;
}

export function createPopoverGroup(clock: Clock, delays = { open: OPEN_DELAY, close: CLOSE_DELAY }): PopoverGroup {
  let open: string | null = null;
  let pendingOpen: { id: string; t: Timer } | null = null;
  let pendingClose: Timer | null = null;
  const subs = new Set<(open: string | null) => void>();
  const set = (id: string | null) => {
    if (id === open) return;
    open = id;
    for (const fn of subs) fn(open);
  };
  const cancelOpen = () => {
    if (pendingOpen) clock.clear(pendingOpen.t);
    pendingOpen = null;
  };
  const cancelClose = () => {
    if (pendingClose !== null) clock.clear(pendingClose);
    pendingClose = null;
  };
  const now = (id: string | null) => {
    cancelOpen();
    cancelClose();
    set(id);
  };
  return {
    get open() {
      return open;
    },
    hoverEnter(id) {
      if (open === id) {
        cancelClose(); // back over the node or into its popover: keep it
        cancelOpen();
        return;
      }
      if (pendingOpen?.id === id) return;
      cancelOpen();
      pendingOpen = {
        id,
        t: clock.set(() => {
          pendingOpen = null;
          cancelClose();
          set(id); // replaces any open one
        }, delays.open),
      };
    },
    hoverLeave(id) {
      if (pendingOpen?.id === id) cancelOpen();
      if (open !== id) return;
      cancelClose();
      pendingClose = clock.set(() => {
        pendingClose = null;
        if (open === id) set(null);
      }, delays.close);
    },
    focus(id) {
      now(id);
    },
    blur(id) {
      if (open === id) now(null);
    },
    tap(id) {
      const was = open === id;
      now(id);
      return was;
    },
    close() {
      now(null);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
