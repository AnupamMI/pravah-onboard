// The dashboards' data requests start while the HTML is still being read — before the page's code has loaded — so
// the data and the code arrive together instead of one after the other. <StatePrefetch /> (a server component on each
// dashboard page) puts the script in the HTML; the first load of each consumer takes the response from it.
// Client-side navigations don't run the script: the consumers simply fetch as before.

/** How old a prefetched response may be and still be used (otherwise a fresh request is made). */
export const PREFETCH_MAX_AGE_MS = 15_000;
import { DEFAULT_VIEWER, viewerFor } from "@/lib/eventScope";

/** The person this browser views the app as (?as=, else the dashboard's default) — /api/state scopes events to them. */
export function currentViewer(): string {
  if (typeof window === "undefined") return DEFAULT_VIEWER.hr;
  return viewerFor(location.pathname, new URLSearchParams(location.search).get("as"));
}

/** /api/state for this viewer. */
export const stateUrl = (viewer: string) => `/api/state?as=${encodeURIComponent(viewer)}`;

type Early = { at: number; res: Promise<{ ok: boolean; status: number; text: string } | null> };
declare global {
  interface Window {
    __pravahEarly?: Record<string, Early>;
  }
}

/** Inline script: starts GET /api/state plus `extra` (paths where "{as}" becomes the viewer: ?as=, else the page's default). */
export function prefetchScript(extra: string[] = []): string {
  const paths = JSON.stringify(["/api/state?as={as}", ...extra]);
  const d = DEFAULT_VIEWER;
  return (
    "try{var l=location.pathname,a=encodeURIComponent(new URLSearchParams(location.search).get('as')||(l.indexOf('/joiner')===0?'" + d.joiner + "':l.indexOf('/manager')===0?'" + d.manager + "':'" + d.hr + "')),e=window.__pravahEarly={},n=Date.now();" +
    paths + ".forEach(function(p){var u=p.replace('{as}',a);e[u]={at:n,res:fetch(u).then(function(r){return r.text().then(function(t){return{ok:r.ok,status:r.status,text:t}})}).catch(function(){return null})}})}catch(x){}"
  );
}

/** The prefetched response for `url`, once (null if there is none, it failed, or it's too old). */
export async function takePrefetched(url: string, now = Date.now()): Promise<{ ok: boolean; status: number; text: string } | null> {
  if (typeof window === "undefined") return null;
  const e = window.__pravahEarly?.[url];
  if (!e) return null;
  delete window.__pravahEarly![url];
  if (now - e.at > PREFETCH_MAX_AGE_MS) return null;
  return e.res;
}

/** The prefetched /api/state body, once (null when there's none or it failed). */
export async function takePrefetchedState(viewer: string, now = Date.now()): Promise<string | null> {
  const r = await takePrefetched(stateUrl(viewer), now);
  return r && r.ok ? r.text : null;
}

/** fetch → JSON, using the prefetched response the first time if there is one. */
export async function fetchJsonEarly(url: string): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const early = await takePrefetched(url);
  if (early) {
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(early.text);
    } catch {
      /* not JSON */
    }
    return { ok: early.ok, status: early.status, json };
  }
  const r = await fetch(url, { cache: "no-store" });
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, status: r.status, json };
}
