"use client";
import { Moon, Sun } from "lucide-react";
import { setTheme, useTheme } from "@/lib/client/theme";

export function ThemeToggle() {
  const theme = useTheme();
  const label = theme === "light" ? "Switch to dark mode" : "Switch to light mode";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
    >
      {/* Both icons render; CSS shows the right one, so it's correct before hydration too. */}
      <Sun aria-hidden strokeWidth={1.5} className="h-4 w-4 [[data-theme=light]_&]:hidden" />
      <Moon aria-hidden strokeWidth={1.5} className="hidden h-4 w-4 [[data-theme=light]_&]:block" />
    </button>
  );
}
