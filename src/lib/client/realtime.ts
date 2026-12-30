// The Supabase client is only needed for live updates, so it loads after the page is up (it's ~250 KB): one shared
// client per tab, created on first use. It reads the auth cookies (@supabase/ssr), so with real login Realtime sends
// the signed-in user's token and row changes follow the per-role RLS policies; in demo mode there is no session.
import type { SupabaseClient } from "@supabase/supabase-js";

let pending: Promise<SupabaseClient> | null = null;

export function realtimeClient(url: string, key: string): Promise<SupabaseClient> {
  pending ??= import("@supabase/ssr").then(({ createBrowserClient }) => createBrowserClient(url, key) as unknown as SupabaseClient);
  return pending;
}
