// Time-slider preview: per browser, never the shared clock. The slider sets a cookie with the date to preview; every
// snapshot this browser asks for is computed for that date on the server (src/lib/timeline.ts), while everyone else
// keeps seeing the demo date. Writes are refused while previewing another date (the UI disables them too).
import { PREVIEW_COOKIE, PREVIEW_NOTE, validPreviewDate } from "@/lib/preview";
import { ActionError } from "./actions";
import type { Store } from "./store";

export { PREVIEW_COOKIE, PREVIEW_NOTE };
export { requestPreview } from "./requestPreview";

/** The preview date in a Cookie header, if it is a valid date. */
export function previewFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === PREVIEW_COOKIE) return validPreviewDate(decodeURIComponent(v.join("=")));
  }
  return null;
}

/** The shared (demo) date. */
export async function clockToday(store: Store): Promise<string> {
  const rows = await store.all<{ today: string }>("app_clock");
  return String(rows[0]?.today ?? "").slice(0, 10);
}

/** Refuse a write from a browser that is previewing another date. */
export async function assertNotPreviewing(req: Request, store: Store): Promise<void> {
  const preview = previewFromCookieHeader(req.headers.get("cookie"));
  if (!preview) return;
  if (preview !== (await clockToday(store))) throw new ActionError(PREVIEW_NOTE, 409);
}
