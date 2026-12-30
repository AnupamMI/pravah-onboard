// Time-slider preview, shared by server and browser: the cookie that holds the previewed date and the note shown while
// write actions are off. See src/lib/server/preview.ts.
export const PREVIEW_COOKIE = "pravah_preview";
export const PREVIEW_NOTE = "Preview mode — go back to today to make changes";
/** The preview lasts at most a day in the browser (the demo resets every night anyway). */
export const PREVIEW_MAX_AGE_S = 24 * 3600;

/** A YYYY-MM-DD date inside the slider's range of years, else null. */
export function validPreviewDate(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v) return null;
  const y = Number(v.slice(0, 4));
  return y >= 2020 && y <= 2035 ? v : null;
}
