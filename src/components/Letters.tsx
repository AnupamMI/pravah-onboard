"use client";
// Exit letters on screen: HR prepares and issues (ExitLetters), the joiner reads and downloads (MyLetters), anyone
// checks a code (VerifyForm on /verify). The PDF is drawn in the browser (src/lib/pdf.ts) — nothing is uploaded.
import { BadgeCheck, Download, FileText, Mail, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { exitOf } from "@/lib/exits";
import { DEFAULT_LETTER_TEMPLATES, LETTER_LABEL, LETTER_TYPES, letterParts, PLACEHOLDERS, type IssuedLetter, type LetterParts, type LetterType } from "@/lib/letters";
import type { Employee, Snapshot } from "@/lib/types";
import { HoldButton } from "./Motion";
import { Section } from "./ui";

async function download(p: LetterParts) {
  const { downloadLetterPdf } = await import("@/lib/pdf");
  await downloadLetterPdf(p);
}

/** The letter as paper: letterhead, reference and date, title, text, signature line, verification code. */
export function LetterPaper({ p }: { p: LetterParts }) {
  return (
    <article className="relative overflow-hidden rounded-[6px] border-2 border-edge bg-raised p-5 text-[14px] leading-[1.6] text-fg sm:p-7" aria-label={`${p.title} preview`}>
      {/* Faint "SAMPLE" watermark, drawn by CSS (::after) so it's decoration only — not text to read or contrast-check. */}
      <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[32deg] text-[64px] font-black tracking-widest text-bad opacity-[0.07] select-none after:content-['SAMPLE']" aria-hidden />
      <div className="h-1.5 bg-accent" aria-hidden />
      <p className="mt-3 text-[20px] font-bold leading-7">{p.company}</p>
      <p className="meta text-[12px]">{p.note}</p>
      <div className="mt-2 border-t-2 border-edge" />
      <p className="mt-3 flex justify-between gap-3 text-[13px]">
        <span>Ref: {p.refNo}</span>
        <span>Date: {p.date}</span>
      </p>
      <p className="mt-4 text-center font-bold tracking-wide uppercase">{p.title}</p>
      <div className="mt-3 space-y-3">
        {p.paragraphs.map((para, i) => (
          <p key={i}>{flagUnknown(para)}</p>
        ))}
      </div>
      <p className="mt-6">For {p.company}</p>
      <div className="mt-8 w-44 border-t border-fg-3" />
      <p className="font-semibold">{p.signatory}</p>
      <p className="meta">{p.signer}</p>
      <p className="mt-5 rounded-[6px] border-2 border-edge px-3 py-2 text-[13px]">
        <b>Verification code: {p.verificationCode}</b> · check it at /verify · SAMPLE from a demo with fictional people and data
      </p>
    </article>
  );
}

/** Unknown placeholders stay as {{key}} in the text: shown highlighted, so they're impossible to miss. */
function flagUnknown(text: string) {
  const parts = text.split(/(\{\{\s*[a-zA-Z]+\s*\}\})/g);
  return parts.map((s, i) =>
    /^\{\{/.test(s) ? (
      <mark key={i} className="rounded-[4px] border-2 border-bad bg-bad-soft px-1 font-semibold text-fg">
        {s} <span className="sr-only">(unknown placeholder)</span>
      </mark>
    ) : (
      s
    ),
  );
}

// ------------------------------------------------------------------ HR
interface Preview {
  type: LetterType;
  template: string;
  text: string;
  unknown: string[];
  problem: string | null;
  parts: LetterParts;
}

export function ExitLetters({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const [letters, setLetters] = useState<IssuedLetter[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => post<{ letters: IssuedLetter[] }>("/api/letters", { action: "list", actorId: me.id }, { read: true }).then((r) => setLetters(r.letters), (e) => setErr((e as Error).message)), [post, me.id]);
  useEffect(() => {
    void load();
  }, [load, snap.events.length]);
  const leaving = snap.employees.filter((e) => e.role === "joiner" && exitOf(snap, e.id)?.kind === "leaving");
  return (
    <Section title="Exit letters" subtitle="Relieving and experience letters — preview, approve, then issue" icon={FileText} id="exit-letters">
      {err && <p className="mb-3 font-medium text-bad" role="alert">{err}</p>}
      {!leaving.length ? (
        <p className="text-fg-2">No one is leaving right now. When someone is marked “Leaving”, their letters are prepared here.</p>
      ) : (
        <ul className="space-y-4">
          {leaving.map((j) => (
            <li key={j.id} className="panel p-4">
              <JoinerLetters joiner={j} snap={snap} me={me} letters={(letters ?? []).filter((l) => l.employee_id === j.id)} loading={!letters} onIssued={load} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function JoinerLetters({ joiner, snap, me, letters, loading, onIssued }: { joiner: Employee; snap: Snapshot; me: Employee; letters: IssuedLetter[]; loading: boolean; onIssued: () => void }) {
  const x = exitOf(snap, joiner.id)!;
  const task = snap.tasks.find((t) => t.id === `${joiner.id}__exit_letter`);
  const [open, setOpen] = useState<LetterType | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[18px] font-bold">{joiner.name}</h3>
        <p className="meta">
          Last working day {x.last_day ? formatDate(x.last_day) : "—"}
          {task ? ` · task “${task.title}”: ${task.status === "completed" ? "done" : `due ${formatDate(task.due_date)}`}` : ""}
        </p>
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {LETTER_TYPES.map((t) => {
          const l = letters.find((x) => x.type === t);
          return (
            <li key={t} className="rounded-[10px] border-2 border-edge bg-surface p-3">
              <p className="font-semibold">{LETTER_LABEL[t]}</p>
              {loading ? (
                <p className="meta mt-1 min-h-[52px]">Checking…</p>
              ) : l ? (
                <IssuedRow l={l} />
              ) : (
                <div className="mt-2 flex min-h-[52px] flex-wrap items-center gap-2">
                  <span className="meta">Not issued yet</span>
                  <button type="button" className="btn btn-sm" aria-expanded={open === t} onClick={() => setOpen(open === t ? null : t)}>
                    <FileText className="h-4 w-4" aria-hidden /> {open === t ? "Close preview" : "Generate"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {open && !letters.some((l) => l.type === open) && <LetterEditor key={open} joiner={joiner} type={open} me={me} onIssued={() => { setOpen(null); onIssued(); }} />}
    </>
  );
}

function IssuedRow({ l }: { l: IssuedLetter }) {
  const p = letterParts(l);
  return (
    <div className="mt-1 space-y-1.5 text-[14px]">
      <p className="inline-flex items-center gap-1.5 font-medium text-ok">
        <BadgeCheck className="h-4 w-4" aria-hidden /> Issued {formatDate(l.issued_at.slice(0, 10))}
      </p>
      <p className="meta">
        {l.ref_no} · code <span className="num font-semibold text-fg">{l.verification_code}</span>
      </p>
      <p className="meta inline-flex items-center gap-1.5">
        <Mail className="h-4 w-4" aria-hidden /> Email to joiner — demo, not really sent
      </p>
      <div>
        <button type="button" className="btn btn-sm" onClick={() => download(p)}>
          <Download className="h-4 w-4" aria-hidden /> Download PDF
        </button>
      </div>
    </div>
  );
}

function LetterEditor({ joiner, type, me, onIssued }: { joiner: Employee; type: LetterType; me: Employee; onIssued: () => void }) {
  const { post } = useData();
  const [body, setBody] = useState(DEFAULT_LETTER_TEMPLATES[type].body);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = useCallback(
    async (text: string) => {
      setBusy("preview");
      setErr(null);
      try {
        setPreview(await post<Preview>("/api/letters", { action: "preview", actorId: me.id, employeeId: joiner.id, type, body: text }));
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [post, me.id, joiner.id, type],
  );
  useEffect(() => {
    let live = true;
    post<Preview>("/api/letters", { action: "preview", actorId: me.id, employeeId: joiner.id, type, body: DEFAULT_LETTER_TEMPLATES[type].body }).then(
      (p) => live && setPreview(p),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [post, me.id, joiner.id, type]);
  const issue = async () => {
    setBusy("issue");
    setErr(null);
    try {
      await post("/api/letters", { action: "issue", actorId: me.id, employeeId: joiner.id, type, body });
      onIssued();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const blocked = !preview || !!preview.problem || preview.unknown.length > 0 || preview.template !== body.trim();
  return (
    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div>
        <label className="block">
          <span className="label">{LETTER_LABEL[type]} — letter text</span>
          <textarea className="input mt-1 min-h-72 font-[inherit] text-[14px] leading-[1.55]" value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
        </label>
        <p className="meta mt-1">
          Placeholders: {PLACEHOLDERS.map((p) => `{{${p.key}}}`).join(" ")}. They&apos;re filled from {joiner.name.split(" ")[0]}&apos;s record when you preview.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => refresh(body)}>
            {busy === "preview" ? "Updating…" : "Update preview"}
          </button>
          <HoldButton onConfirm={() => void issue()} disabled={(busy !== null && busy !== "issue") || blocked} busy={busy === "issue"} failed={!!err} icon={<ShieldCheck className="h-4 w-4" aria-hidden />} srDone="Letter issued">
            Approve &amp; issue
          </HoldButton>
        </div>
        <div aria-live="polite" className="mt-2 space-y-1 text-[14px]">
          {preview?.problem && <p className="font-medium text-bad">{preview.problem}</p>}
          {preview && preview.unknown.length > 0 && (
            <p className="font-medium text-bad">
              Unknown placeholder{preview.unknown.length > 1 ? "s" : ""}: {preview.unknown.map((u) => `{{${u}}}`).join(", ")} — fix the text, then update the preview.
            </p>
          )}
          {preview && preview.template !== body.trim() && !busy && <p className="meta">You changed the text — update the preview before issuing.</p>}
          {preview && !blocked && <p className="meta">Issuing freezes this text, gives it reference {preview.parts.refNo} and a verification code, and marks the letter ready for {joiner.name.split(" ")[0]}.</p>}
          {err && <p className="font-medium text-bad" role="alert">{err}</p>}
        </div>
      </div>
      <div className="min-h-[420px]">{preview ? <LetterPaper p={preview.parts} /> : <div className="h-full rounded-[6px] border-2 border-dashed border-hairline" aria-hidden />}</div>
    </div>
  );
}

// ------------------------------------------------------------------ joiner
export function MyLetters({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const [letters, setLetters] = useState<IssuedLetter[] | null>(null);
  const [view, setView] = useState<string | null>(null);
  const leaving = exitOf(snap, me.id)?.kind === "leaving";
  useEffect(() => {
    if (!leaving) return;
    post<{ letters: IssuedLetter[] }>("/api/letters", { action: "list", actorId: me.id }, { read: true }).then((r) => setLetters(r.letters), () => setLetters([]));
  }, [post, me.id, leaving, snap.events.length]);
  if (!leaving) return null;
  return (
    <Section title="Your letters" subtitle="Your relieving and experience letters — download as PDF" icon={FileText} id="your-letters">
      {!letters ? (
        <p className="meta min-h-[60px]">Loading…</p>
      ) : !letters.length ? (
        <p className="text-fg-2">HR hasn&apos;t issued your letters yet. The relieving letter comes after your last working day.</p>
      ) : (
        <ul className="space-y-3">
          {letters.map((l) => (
            <li key={l.id} className="panel p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">{LETTER_LABEL[l.type]}</p>
                  <p className="meta">
                    Issued {formatDate(l.issued_at.slice(0, 10))} · {l.ref_no} · code <span className="num font-semibold text-fg">{l.verification_code}</span>
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-sm" aria-expanded={view === l.id} onClick={() => setView(view === l.id ? null : l.id)}>
                    {view === l.id ? "Hide" : "View"}
                  </button>
                  <button type="button" className="btn-primary btn-sm" onClick={() => download(letterParts(l))}>
                    <Download className="h-4 w-4" aria-hidden /> Download PDF
                  </button>
                </div>
              </div>
              {view === l.id && (
                <div className="mt-3">
                  <LetterPaper p={letterParts(l)} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ public /verify
type Verdict = { valid: false } | { valid: true; type: string; issued: string; company: string; name: string };

export function VerifyForm() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Verdict | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      const r = await fetch("/api/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Check failed");
      setRes(j.result as Verdict);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1">
          <span className="label">Verification code</span>
          <input className="input num text-[18px] tracking-widest uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX" maxLength={12} autoComplete="off" required />
        </label>
        <button type="submit" className="btn-primary" disabled={busy || code.trim().length < 8}>
          {busy ? "Checking…" : "Check"}
        </button>
      </form>
      <div aria-live="polite" className="mt-4 min-h-[132px]">
        {err && <p className="font-medium text-bad" role="alert">{err}</p>}
        {res?.valid === false && (
          <p className="rounded-[10px] border-2 border-edge bg-bad-soft p-3 font-semibold">Not valid — no letter has this code. Check the code, or ask the issuer.</p>
        )}
        {res?.valid && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-[10px] border-2 border-edge bg-ok-soft p-3">
            <dt className="font-semibold">Result</dt>
            <dd className="inline-flex items-center gap-1.5 font-semibold">
              <BadgeCheck className="h-4 w-4" aria-hidden /> Valid
            </dd>
            <dt className="font-semibold">Letter</dt>
            <dd>{res.type}</dd>
            <dt className="font-semibold">Issued</dt>
            <dd>{res.issued}</dd>
            <dt className="font-semibold">Company</dt>
            <dd>{res.company}</dd>
            <dt className="font-semibold">Person</dt>
            <dd>{res.name}</dd>
          </dl>
        )}
      </div>
    </div>
  );
}
