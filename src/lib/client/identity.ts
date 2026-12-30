"use client";
// Demo identity: who you are comes from ?as=<employee id>. There is no login — the role switcher is honest
// about that in the header. Server routes still check permissions for the chosen person.
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { DEFAULT_VIEWER } from "@/lib/eventScope";
import type { Employee, Role, Snapshot } from "@/lib/types";
import { useData } from "./data";

export const DEFAULT_AS: Record<"joiner" | "manager" | "hr", string> = DEFAULT_VIEWER;

export function useIdentity(snap: Snapshot | null, page: "joiner" | "manager" | "hr"): Employee | null {
  const params = useSearchParams();
  // Real login: the server says who you are (the verified session); ?as= means nothing.
  const signedIn = snap?.auth === "session" ? (snap.employees.find((e) => e.id === snap.viewer) ?? null) : undefined;
  const wanted = params.get("as") ?? DEFAULT_AS[page];
  // Switching person refetches: /api/state sends each person only the activity events they may see.
  const { ensureViewer } = useData();
  useEffect(() => ensureViewer(), [wanted, ensureViewer]);
  // Buddies use the manager page in a slim "buddy" mode (their joiners, what they confirm).
  const allowed: Role[] = page === "hr" ? ["hr"] : page === "manager" ? ["manager", "buddy"] : ["joiner"];
  if (signedIn !== undefined) return signedIn;
  const found = snap?.employees.find((e) => e.id === wanted && allowed.includes(e.role));
  return found ?? snap?.employees.find((e) => e.id === DEFAULT_AS[page]) ?? null;
}

export function dashboardFor(e: Employee): string {
  const page = e.role === "hr" ? "hr" : e.role === "manager" || e.role === "buddy" ? "manager" : "joiner";
  return `/${page}?as=${e.id}`;
}

export function useEmbed(): boolean {
  return useSearchParams().get("embed") === "1";
}
