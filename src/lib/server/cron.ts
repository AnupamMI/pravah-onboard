// Vercel Cron authorisation: a cron request carries `Authorization: Bearer <CRON_SECRET>` when the CRON_SECRET env var
// is set (server-only; never in code, never logged). Without it the protected jobs never run.
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time check of the Authorization header against CRON_SECRET (at least 16 characters). */
export function cronAuthorised(header: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < 16 || !header) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}
