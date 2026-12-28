import { forbidden } from "next/navigation";
import { Suspense } from "react";
import { AiAuditPage } from "@/components/AiAudit";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const metadata = { title: "AI audit" };
export const dynamic = "force-dynamic";

// HR only. Identity is the demo's ?as= switcher (no login): anyone else gets a real 403 (forbidden.tsx), and
// GET /api/ai-audit checks the role again.
export default async function Page({ searchParams }: { searchParams: Promise<{ as?: string | string[] }> }) {
  const as = (await searchParams).as;
  if (as !== undefined) {
    const id = Array.isArray(as) ? as[0] : as;
    const person = await getStore().get<Employee>("employees", id).catch(() => null);
    if (person?.role !== "hr") forbidden();
  }
  return (
    <Suspense>
      <AiAuditPage />
    </Suspense>
  );
}
