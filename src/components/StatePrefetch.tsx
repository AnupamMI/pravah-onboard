import { preload } from "react-dom";
import { prefetchScript } from "@/lib/client/statePrefetch";

/**
 * Starts loading the page's data from the HTML itself (see src/lib/client/statePrefetch.ts). The <link rel=preload>
 * (put in <head> by React) starts /api/state as soon as the HTML arrives — before the stylesheet, which holds inline
 * scripts back; the script's fetch then picks up that response.
 */
export function StatePrefetch({ extra = [] }: { extra?: string[] }) {
  preload("/api/state", { as: "fetch", crossOrigin: "anonymous" });
  return <script dangerouslySetInnerHTML={{ __html: prefetchScript(extra) }} />;
}
