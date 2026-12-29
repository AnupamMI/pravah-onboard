import { Suspense } from "react";
import { StatePrefetch } from "@/components/StatePrefetch";
import { AiAuditPage } from "@/components/AiAudit";
import { NotAllowed } from "@/components/NotAllowed";
import { isHrPerson } from "@/lib/server/hrAccess";
import { getStore } from "@/lib/server/store";

export const metadata = { title: "AI Control Room" };
export const dynamic = "force-dynamic";

// HR only. Identity is the demo's ?as= switcher (no login). src/proxy.ts answers anyone else with HTTP 403 and the
// "Not allowed" page before this renders; the check here is a second line, and GET /api/ai-audit checks again.
export default async function Page({ searchParams }: { searchParams: Promise<{ as?: string | string[] }> }) {
  const as = (await searchParams).as;
  if (as !== undefined && !(await isHr(Array.isArray(as) ? as[0] : as))) return <NotAllowed />;
  return (
    <>
      <StatePrefetch extra={["/api/ai-audit?actorId={as}", "/api/scenarios?actorId={as}"]} />
      <Suspense>
        <AiAuditPage />
      </Suspense>
    </>
  );
}

const isHr = (id: string) => isHrPerson(id, getStore);
