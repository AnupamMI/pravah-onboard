"use client";
// Light/dark theme (adapted from Pravah). Light is the default; the saved choice is applied before first paint.
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const KEY = "pravah-onboard:theme";
const listeners = new Set<() => void>();

function read(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {}
  listeners.forEach((l) => l());
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      // Another tab or the /demo parent page changed the theme: follow it.
      const onStorage = (e: StorageEvent) => {
        if (e.key === KEY) {
          document.documentElement.dataset.theme = e.newValue === "dark" ? "dark" : "light";
          cb();
        }
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(cb);
        window.removeEventListener("storage", onStorage);
      };
    },
    read,
    () => "light",
  );
}

export const THEME_SCRIPT = `try{var t=localStorage.getItem("${KEY}");document.documentElement.dataset.theme=t==="dark"?"dark":"light"}catch(e){}`;
