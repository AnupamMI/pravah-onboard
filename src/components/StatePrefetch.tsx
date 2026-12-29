import { prefetchScript } from "@/lib/client/statePrefetch";

/** Starts loading the page's data from the HTML itself (see src/lib/client/statePrefetch.ts). */
export function StatePrefetch({ extra = [] }: { extra?: string[] }) {
  return <script dangerouslySetInnerHTML={{ __html: prefetchScript(extra) }} />;
}
