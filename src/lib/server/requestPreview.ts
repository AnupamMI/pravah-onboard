// The time-slider preview date of the request being handled (src/lib/server/preview.ts). Its own module, with no
// imports from the store, so the store can use it without an import cycle.
import { PREVIEW_COOKIE, validPreviewDate } from "@/lib/preview";

/** The preview date in this request's cookie, or null (also outside a request: scripts, tests, the cron job). */
export async function requestPreview(): Promise<string | null> {
  try {
    const { cookies } = await import("next/headers");
    return validPreviewDate((await cookies()).get(PREVIEW_COOKIE)?.value);
  } catch {
    return null;
  }
}
