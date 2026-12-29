// The dashboards' data requests start while the HTML is still being read — before the page's code has loaded — so
// the data and the code arrive together instead of one after the other. <StatePrefetch /> (a server component on each
// dashboard page) puts the script in the HTML; the first load of each consumer takes the response from it.
// Client-side navigations don't run the script: the consumers simply fetch as before.

/** How old a prefetched response may be and still be used (otherwise a fresh request is made). */
export const PREFETCH_MAX_AGE_MS = 15_000;
/** The default identity when the URL has no ?as= (useIdentity falls back to the same people). */
export const DEFAULT_AS = "emp_meera";

type Early = { at: number; res: Promise<{ ok: boolean; status: number; text: string } | null> };
declare global {
  interface Window {
    __pravahEarly?: Record<string, Early>;
  }
}

/** Inline script: starts GET /api/state plus `extra` (paths where "{as}" becomes the ?as= person). */
export function prefetchScript(extra: string[] = []): string {
  const paths = JSON.stringify(["/api/state", ...extra]);
  return (
    "try{var a=encodeURIComponent(new URLSearchParams(location.search).get('as')||'" + DEFAULT_AS + "'),e=window.__pravahEarly={},n=Date.now();" +
    paths + ".forEach(function(p){var u=p.replace('{as}',a);e[u]={at:n,res:fetch(u,{cache:'no-store'}).then(function(r){return r.text().then(function(t){return{ok:r.ok,status:r.status,text:t}})}).catch(function(){return null})}})}catch(x){}"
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
export async function takePrefetchedState(now = Date.now()): Promise<string | null> {
  const r = await takePrefetched("/api/state", now);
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
