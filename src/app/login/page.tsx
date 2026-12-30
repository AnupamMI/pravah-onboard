import { LoginPanel } from "@/components/LoginPanel";
import { isDemoMode } from "@/lib/authMode";

export const metadata = { title: "Sign in", robots: { index: false } };
export const dynamic = "force-dynamic";

// Real login (DEMO_MODE=false): Google or Microsoft through Supabase Auth, or an email magic link (for local testing).
// In demo mode there is nothing to sign in to — the page says so.
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return <LoginPanel demo={isDemoMode()} next={safeNext(next)} error={error ?? null} />;
}

/** Only a local path may follow sign-in (no open redirect). */
function safeNext(next: string | undefined): string {
  return next && /^\/(?!\/)[\w\-/?=&.%]*$/.test(next) ? next : "/";
}
