"use client";
// Sign in with Supabase Auth: Google or Microsoft (OAuth), or an email magic link (for local testing). The browser
// only starts the flow; the session is set in an HTTP-only cookie by /auth/callback, and the server decides who you
// are from that verified session (src/lib/server/auth/identity.ts).
import { LogIn, Mail } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Provider = "google" | "azure";
const ERRORS: Record<string, string> = {
  no_employee: "You're signed in, but no employee record uses this email. Ask HR to add you, then sign in again.",
  callback: "Sign-in didn't finish. Please try again.",
};

async function client() {
  const { createBrowserClient } = await import("@supabase/ssr");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Sign-in isn't set up yet. Please ask your admin.");
  return createBrowserClient(url, key);
}

export function LoginPanel({ demo, next, error }: { demo: boolean; next: string; error: string | null }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<Provider | "email" | null>(null);
  const [msg, setMsg] = useState<string | null>(error ? (ERRORS[error] ?? ERRORS.callback) : null);
  const [sent, setSent] = useState(false);
  const redirectTo = () => `${location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  const oauth = async (provider: Provider) => {
    setBusy(provider);
    setMsg(null);
    try {
      const { error: e } = await (await client()).auth.signInWithOAuth({ provider, options: { redirectTo: redirectTo(), scopes: provider === "azure" ? "email" : undefined } });
      if (e) throw e;
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(null);
    }
  };
  const magic = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!email.trim()) return;
    setBusy("email");
    setMsg(null);
    try {
      const { error: e } = await (await client()).auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo(), shouldCreateUser: true } });
      if (e) throw e;
      setSent(true);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-16">
      <div className="card space-y-5">
        <div className="label">Pravah Onboard</div>
        <h1 className="font-display text-2xl font-bold">Sign in</h1>
        {demo ? (
          <p className="text-fg-2">
            This is the public demo: there&apos;s no login. Pick a person in the header instead. <Link href="/" className="font-semibold text-accent-text underline-offset-2 hover:underline">Back to the start</Link>
          </p>
        ) : (
          <>
            <p className="text-fg-2">Use your work account. Your role and team come from the HR record for your email.</p>
            <div className="grid gap-2">
              <button type="button" className="btn justify-center" disabled={!!busy} onClick={() => oauth("google")}>
                <LogIn className="h-4 w-4" aria-hidden /> {busy === "google" ? "Opening Google…" : "Continue with Google"}
              </button>
              <button type="button" className="btn justify-center" disabled={!!busy} onClick={() => oauth("azure")}>
                <LogIn className="h-4 w-4" aria-hidden /> {busy === "azure" ? "Opening Microsoft…" : "Continue with Microsoft"}
              </button>
            </div>
            <form onSubmit={magic} className="space-y-2 border-t-2 border-line pt-4">
              <label htmlFor="login-email" className="label block">
                Or get a sign-in link by email
              </label>
              <div className="flex gap-2">
                <input id="login-email" type="email" required autoComplete="email" className="input min-w-0 flex-1" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
                <button type="submit" className="btn btn-primary" disabled={!!busy}>
                  <Mail className="h-4 w-4" aria-hidden /> {busy === "email" ? "Sending…" : "Send link"}
                </button>
              </div>
              {sent && <p role="status" className="meta">Check your inbox for the sign-in link.</p>}
            </form>
          </>
        )}
        {msg && (
          <p role="alert" className="font-semibold text-bad">
            {msg}
          </p>
        )}
      </div>
    </main>
  );
}
