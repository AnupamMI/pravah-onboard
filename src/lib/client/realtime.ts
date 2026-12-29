// The Supabase client is only needed for live updates, so it loads after the page is up (it's ~250 KB): one shared
// client per tab, created on first use.
import type { SupabaseClient } from "@supabase/supabase-js";

let pending: Promise<SupabaseClient> | null = null;

export function realtimeClient(url: string, key: string): Promise<SupabaseClient> {
  pending ??= import("@supabase/supabase-js").then(({ createClient }) => createClient(url, key, { auth: { persistSession: false } }));
  return pending;
}
