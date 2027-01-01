import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ActionError } from "./actions";
import { withAiContext } from "./audit";
import { isDemoMode } from "@/lib/authMode";
import { resolveActorId } from "./auth/identity";
import { assertNotPreviewing } from "./preview";
import { getStore } from "./store";

/**
 * Parse a JSON body with zod, run the handler, map errors to clean JSON responses. Every POST is a write unless
 * `opts.read` says it only reads (for that body): a write from a browser previewing another date with the time slider
 * is refused with "Preview mode — go back to today to make changes".
 */
export async function handle<S extends z.ZodType>(req: Request, schema: S, fn: (body: z.infer<S>) => Promise<unknown>, opts: { read?: boolean | ((body: z.infer<S>) => boolean) } = {}) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  }
  try {
    // Real login (DEMO_MODE=false): the acting person is the verified session's, whatever actorId the body claims.
    if (!isDemoMode() && parsed.data && typeof parsed.data === "object" && "actorId" in parsed.data) (parsed.data as { actorId: string }).actorId = await resolveActorId(req, null);
    const read = typeof opts.read === "function" ? opts.read(parsed.data) : !!opts.read;
    if (!read) await assertNotPreviewing(req, getStore());
    // The caller's id is kept in memory for the AI audit to record their role (never the id itself).
    const actorId = (parsed.data as { actorId?: unknown } | null)?.actorId;
    return NextResponse.json({ ok: true, result: await withAiContext({ actorId: typeof actorId === "string" ? actorId : null }, () => fn(parsed.data)) });
  } catch (e) {
    if (e instanceof ActionError) return NextResponse.json({ error: e.message, ...(e.conflict ? { conflict: true } : {}) }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export const id = z.string().min(1).max(120);
export const source = z.string().max(64).optional();
