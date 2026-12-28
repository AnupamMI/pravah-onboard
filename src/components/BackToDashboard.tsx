"use client";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useData } from "@/lib/client/data";
import { dashboardFor } from "@/lib/client/identity";

/** "Back to your dashboard", for the person in ?as= (home if unknown). */
export function BackToDashboard() {
  const { snap } = useData();
  const as = useSearchParams().get("as");
  const me = snap?.employees.find((e) => e.id === as);
  return (
    <Link href={me ? dashboardFor(me) : "/"} className="btn-primary w-fit">
      <ArrowLeft className="h-4 w-4" aria-hidden /> {me ? `Back to your dashboard` : "Back to the start page"}
    </Link>
  );
}
