import { Suspense } from "react";
import { AiAuditPage } from "@/components/AiAudit";
import { NotAllowed } from "@/components/NotAllowed";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const metadata = { title: "AI Control Room" };
export const dynamic = "force-dynamic";

// HR only. Identity is the demo's ?as= switcher (no login). src/proxy.ts answers anyone else with HTTP 403 and the
// "Not allowed" page before this renders; the check here is a second line, and GET /api/ai-audit checks again.
export default async function Page({ searchParams }: { searchParams: Promise<{ as?: string | string[] }> }) {
  const as = (await searchParams).as;
  if (as !== undefined && !(await isHr(Array.isArray(as) ? as[0] : as))) return <NotAllowed />;
  return (
    <Suspense>
      <AiAuditPage />
    </Suspense>
  );
}

async function isHr(id: string): Promise<boolean> {
  return (await getStore().get<Employee>("employees", id).catch(() => null))?.role === "hr";
}
