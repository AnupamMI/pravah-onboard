"use client";
// Sections fade / slide in once, the first time they scroll into view. Only content that starts below the fold is
// held back (nothing above the fold ever blinks), and nothing moves with prefers-reduced-motion.
import { useEffect } from "react";

export function RevealOnScroll({ selector, version = "" }: { selector: string; version?: string }) {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const t = setTimeout(() => {
      const els = [...document.querySelectorAll<HTMLElement>(selector)].filter((e) => !e.dataset.reveal && e.getBoundingClientRect().top > window.innerHeight);
      if (!els.length) return;
      const io = new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            (en.target as HTMLElement).dataset.reveal = "in";
            io.unobserve(en.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px" },
      );
      for (const e of els) {
        e.dataset.reveal = "wait";
        io.observe(e);
      }
      cleanup = () => {
        io.disconnect();
        for (const e of els) if (e.dataset.reveal === "wait") e.dataset.reveal = "in";
      };
    }, 50);
    let cleanup = () => {};
    return () => {
      clearTimeout(t);
      cleanup();
    };
  }, [selector, version]);
  return null;
}
