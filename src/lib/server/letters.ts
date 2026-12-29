// Exit letters (server). HR previews a letter from the template (unknown placeholders flagged), then "Approve &
// issue" — a human click — writes the frozen letter, its reference number and verification code, the exit task it
// completes and the event in ONE atomic store write (409 if someone else just issued it). Who may read letters: the
// joiner their own, HR all, nobody else (a manager included). The table has no browser access at all.
//
// Verification code: an HMAC-SHA256 of (reference, employee, issued_at) with a server-side secret
// (LETTER_SIGNING_SECRET, set in the environment only — never in code or commits). Without the secret nobody can
// produce a valid code, and /verify recomputes it, so an edited row or a guessed code doesn't check out.
import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { exitsAsOf } from "@/lib/exits";
import { CODE_ALPHABET, DEFAULT_LETTER_TEMPLATES, fillTemplate, LETTER_ISSUER, LETTER_LABEL, LETTER_TYPES, letterId, letterParts, letterProblem, letterVars, maskName, nextRefNo, normaliseCode, type IssuedLetter, type LetterType } from "@/lib/letters";
import { formatLongDate } from "@/lib/dates";
import { simStamp } from "@/lib/timeline";
import type { Employee, ExitRecord, Task } from "@/lib/types";
import { ActionError, atomically, eventRow, getToday } from "./actions";
import { getStore, type Store } from "./store";

const g = globalThis as unknown as { __letterSecret?: string };

/**
 * The signing secret: LETTER_SIGNING_SECRET (≥ 32 characters). In memory mode (local runs, no database) a random
 * per-process secret is used instead, so letters issued in that session verify only in that session. With the live
 * database and no secret, issuing is refused — a letter must never carry a code anyone could recompute.
 */
export function signingSecret(store: Store, env: string | undefined = process.env.LETTER_SIGNING_SECRET): string {
  const s = env?.trim();
  if (s && s.length >= 32) return s;
  if (store.mode === "memory") return (g.__letterSecret ??= randomBytes(32).toString("hex"));
  throw new ActionError("Letter signing isn't set up on this server yet, so letters can't be issued (setup: README, Documents)", 503);
}

/** 8 characters (40 bits) of HMAC-SHA256(secret, "ref|employee|issued_at"), shown as XXXX-XXXX. */
export function verificationCode(secret: string, refNo: string, employeeId: string, issuedAt: string): string {
  // The time is normalised, so the database's timestamp format (…+00:00, microseconds) gives the same code.
  const at = new Date(issuedAt).toISOString();
  const mac = createHmac("sha256", secret).update(`${refNo}|${employeeId}|${at}`).digest();
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(mac[i]);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out = CODE_ALPHABET[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

const sameCode = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function people(store: Store) {
  return store.all<Employee>("employees");
}

/** Letters this person may see: a joiner their own, HR everyone's, anyone else (a manager, a buddy) none. */
export async function listLetters(actorId: string, store: Store = getStore()): Promise<IssuedLetter[]> {
  const actor = (await people(store)).find((e) => e.id === actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr" && actor.role !== "joiner") throw new ActionError("Letters are visible only to the joiner and HR", 403);
  const all = await store.all<IssuedLetter>("issued_documents");
  return (actor.role === "hr" ? all : all.filter((l) => l.employee_id === actor.id)).sort((a, b) => b.issued_at.localeCompare(a.issued_at));
}

async function hrContext(store: Store, actorId: string, employeeId: string) {
  const [employees, exits, today] = await Promise.all([people(store), store.all<ExitRecord>("exits"), getToday(store)]);
  const actor = employees.find((e) => e.id === actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr") throw new ActionError("Only HR can prepare and issue letters", 403);
  const joiner = employees.find((e) => e.id === employeeId && e.role === "joiner");
  if (!joiner) throw new ActionError("Joiner not found", 404);
  const exit = exitsAsOf(exits, today).find((x) => x.employee_id === joiner.id) ?? null;
  return { actor, joiner, exit, today };
}

const templateBody = (type: LetterType, body?: string | null) => (body?.trim() ? body.trim() : DEFAULT_LETTER_TEMPLATES[type].body);

/** The letter as it would be issued today: filled text, unknown placeholders, the next reference, and any problem. */
export async function previewLetter(input: { actorId: string; employeeId: string; type: LetterType; body?: string | null }, store: Store = getStore()) {
  const { joiner, exit, today } = await hrContext(store, input.actorId, input.employeeId);
  const used = (await store.all<IssuedLetter>("issued_documents")).map((l) => l.ref_no);
  const refNo = nextRefNo(used, today.slice(0, 4));
  const body = templateBody(input.type, input.body);
  const { text, unknown } = fillTemplate(body, letterVars(joiner, exit ?? { last_day: null }, today, refNo));
  const signer = await signerName(store);
  return {
    type: input.type,
    template: body,
    text,
    unknown,
    problem: letterProblem(input.type, exit, today),
    parts: letterParts({ ref_no: refNo, issued_at: today, title: DEFAULT_LETTER_TEMPLATES[input.type].title, body: text, verification_code: "XXXX-XXXX", issuer: LETTER_ISSUER.name, signer }),
  };
}

async function signerName(store: Store) {
  const hr = (await people(store)).find((e) => e.role === "hr");
  return hr ? `${hr.name}, ${hr.designation}` : "HR";
}

/** Approve & issue (HR's click). Frozen text, next reference, HMAC code; completes the exit-letter task once both exist. */
export async function issueLetter(input: { actorId: string; employeeId: string; type: LetterType; body?: string | null; source?: string }, store: Store = getStore()) {
  const { actor, joiner, exit, today } = await hrContext(store, input.actorId, input.employeeId);
  const problem = letterProblem(input.type, exit, today);
  if (problem) throw new ActionError(problem, 400);
  const secret = signingSecret(store);
  const existing = await store.all<IssuedLetter>("issued_documents");
  if (existing.some((l) => l.id === letterId(joiner.id, input.type))) throw new ActionError(`${LETTER_LABEL[input.type]} for ${joiner.name} was already issued — refreshed`, 409, true);
  const refNo = nextRefNo(existing.map((l) => l.ref_no), today.slice(0, 4));
  const { text, unknown } = fillTemplate(templateBody(input.type, input.body), letterVars(joiner, exit!, today, refNo));
  if (unknown.length) throw new ActionError(`Not issued: unknown placeholder${unknown.length > 1 ? "s" : ""} ${unknown.map((u) => `{{${u}}}`).join(", ")} — fix the text first`, 400);
  if (text.length < 20 || text.length > 4000) throw new ActionError("The letter text should be 20 to 4,000 characters", 400);
  const issuedAt = simStamp(today);
  const letter: IssuedLetter = {
    id: letterId(joiner.id, input.type),
    employee_id: joiner.id,
    type: input.type,
    ref_no: refNo,
    verification_code: verificationCode(secret, refNo, joiner.id, issuedAt),
    title: DEFAULT_LETTER_TEMPLATES[input.type].title,
    body: text,
    issued_at: issuedAt,
    issued_by: actor.id,
    issuer: LETTER_ISSUER.name,
    signer: await signerName(store),
  };
  // The exit task "Relieving & experience letter" is done when both letters exist.
  const others = LETTER_TYPES.filter((t) => t !== input.type);
  const both = others.every((t) => existing.some((l) => l.id === letterId(joiner.id, t)));
  const task = (await store.all<Task>("tasks")).find((t) => t.id === `${joiner.id}__exit_letter`);
  const taskWrite = both && task && task.status !== "completed" ? { id: task.id, expected: task.status, patch: { status: "completed", completed_at: issuedAt, updated_by: actor.id } } : null;
  const event = eventRow(
    {
      actor: actor.id,
      action: "letter.issued",
      entity: "employee",
      entity_id: joiner.id,
      before: null,
      // Metadata only: never the letter text. The email step is SIMULATED (nothing is sent).
      after: { type: input.type, ref_no: refNo, task_completed: !!taskWrite, email: "simulated" },
      source: input.source,
    },
    today,
  );
  await atomically(() => store.issueLetter({ letter: letter as unknown as Record<string, unknown>, task: taskWrite, event }), `${LETTER_LABEL[input.type]} was just issued by someone else — refreshed`);
  return { id: letter.id, ref_no: refNo, verification_code: letter.verification_code, task_completed: !!taskWrite };
}

/** Public check of a code: valid + letter type + issue date + issuer (sample) + the name masked. Nothing else. */
export async function verifyLetterCode(code: string, store: Store = getStore(), secret?: string) {
  const c = normaliseCode(code);
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c)) return { valid: false as const };
  const letter = (await store.all<IssuedLetter>("issued_documents")).find((l) => l.verification_code === c);
  if (!letter) return { valid: false as const };
  let key: string;
  try {
    key = secret ?? signingSecret(store);
  } catch {
    return { valid: false as const };
  }
  // Recomputed from the stored reference, person and time: a row edited after issue no longer matches.
  if (!sameCode(verificationCode(key, letter.ref_no, letter.employee_id, letter.issued_at), c)) return { valid: false as const };
  const person = (await people(store)).find((e) => e.id === letter.employee_id);
  return {
    valid: true as const,
    type: LETTER_LABEL[letter.type],
    issued: formatLongDate(letter.issued_at.slice(0, 10)),
    company: `${letter.issuer} (sample)`,
    name: maskName(person?.name ?? "—"),
  };
}
