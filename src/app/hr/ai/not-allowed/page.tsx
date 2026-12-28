import { NotAllowed } from "@/components/NotAllowed";

export const metadata = { title: "Not allowed", robots: { index: false } };

// Shown in place of /hr/ai for anyone but HR; src/proxy.ts rewrites to it with HTTP 403 (the URL stays /hr/ai).
export default function Page() {
  return <NotAllowed />;
}
