// DEMO_MODE (server env, default true): the person switcher (?as=) and actorId in request bodies decide who you are,
// as in the public demo. DEMO_MODE=false: real login — the server takes the person and role ONLY from the verified
// Supabase Auth session and ignores ?as= and actorId. See docs/SECURITY.md.
export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  return (env.DEMO_MODE ?? "true").trim().toLowerCase() !== "false";
}
