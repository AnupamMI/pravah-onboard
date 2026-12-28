// HR-only pages: anyone else gets HTTP 403 and the "Not allowed — HR only" page (the URL stays the same).
// Identity is the demo's ?as= switcher (no login); with no ?as= the HR page shows the default HR person.
import { NextResponse, type NextRequest } from "next/server";
import { getStore } from "@/lib/server/store";
import type { Employee } from "@/lib/types";

export const config = { matcher: ["/hr/ai"] };

export async function proxy(req: NextRequest) {
  const as = req.nextUrl.searchParams.get("as");
  if (as === null) return NextResponse.next();
  const person = await getStore().get<Employee>("employees", as).catch(() => null);
  if (person?.role === "hr") return NextResponse.next();
  const to = new URL("/hr/ai/not-allowed", req.url);
  to.search = req.nextUrl.search;
  return NextResponse.rewrite(to, { status: 403 });
}
