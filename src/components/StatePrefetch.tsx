import { prefetchScript } from "@/lib/client/statePrefetch";

/**
 * Starts loading the page's data from the HTML itself (see src/lib/client/statePrefetch.ts), for the person the page
 * is viewed as. Deliberately no <link rel=preload>: Next.js link prefetches would carry that hint to other pages and
 * fetch another person's data (e.g. HR's activity) into a joiner's browser. The inline script runs only on a real load.
 */
export function StatePrefetch({ extra = [] }: { extra?: string[] }) {
  return <script dangerouslySetInnerHTML={{ __html: prefetchScript(extra) }} />;
}
