// Exit letters: templates, masking, numbering, HMAC verification codes, who may read them, and the issue flow.
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import { DEFAULT_LETTER_TEMPLATES, fillTemplate, letterProblem, letterVars, maskCTC, maskName, nextRefNo, normaliseCode, type IssuedLetter } from "@/lib/letters";
import { raiseExit } from "@/lib/server/exits";
import { issueLetter, listLetters, previewLetter, signingSecret, verificationCode, verifyLetterCode } from "@/lib/server/letters";
import { freshMemory, memoryStore, type Store } from "@/lib/server/store";
import type { Employee, Task } from "@/lib/types";

const SECRET = "test-secret-0123456789-0123456789-abcdef";
let store: Store;
let today: string;
const AARAV = "emp_aarav";

beforeEach(async () => {
  process.env.LETTER_SIGNING_SECRET = SECRET;
  store = memoryStore(freshMemory());
  today = String((await store.all<{ today: string }>("app_clock"))[0].today).slice(0, 10);
});
const setToday = (d: string) => store.update("app_clock", 1, { today: d });
const leave = (lastDay = addDays(today, 5)) => raiseExit({ actorId: "emp_meera", employeeId: AARAV, kind: "leaving", reason: "personal", lastDay }, store);
const letters = () => store.all<IssuedLetter>("issued_documents");

describe("Letters: templates, masking, numbering (pure)", () => {
  it("fills every placeholder; an unknown one stays in the text and is flagged", () => {
    const vars = { name: "Tara Joshi", role: "Analyst" };
    expect(fillTemplate("Dear {{name}}, you were {{ role }}.", vars)).toEqual({ text: "Dear Tara Joshi, you were Analyst.", unknown: [] });
    const r = fillTemplate("Dear {{name}} — {{salary}} and {{nmae}} and {{salary}}", vars);
    expect(r.unknown).toEqual(["salary", "nmae"]);
    expect(r.text).toBe("Dear Tara Joshi — {{salary}} and {{nmae}} and {{salary}}");
    // Not a prototype key either.
    expect(fillTemplate("{{constructor}}", {}).unknown).toEqual(["constructor"]);
  });
  it("the default templates use only known placeholders", () => {
    const j = { id: "emp_x", name: "Tara Joshi", department: "Product", designation: "Analyst", joining_date: "2026-10-01" } as Employee;
    for (const t of Object.values(DEFAULT_LETTER_TEMPLATES)) expect(fillTemplate(t.body, letterVars(j, { last_day: "2026-12-31" }, "2027-01-02", "PDC/HR/2027/0001")).unknown).toEqual([]);
    expect(fillTemplate(DEFAULT_LETTER_TEMPLATES.experience_letter.body, letterVars(j, { last_day: "2026-12-31" }, "2027-01-02", "R")).text).toContain("from 1 October 2026 to 31 December 2026");
  });
  it("CTC masking keeps only the leading lakhs digits", () => {
    expect(maskCTC(1850000)).toBe("₹18,XX,XXX per year");
    expect(maskCTC(950000)).toBe("₹9,XX,XXX per year");
    expect(maskCTC(12500000)).toBe("₹1,XX,XX,XXX per year");
  });
  it("reference numbers count up per year, from the highest used", () => {
    expect(nextRefNo([], "2026")).toBe("PDC/HR/2026/0001");
    expect(nextRefNo(["PDC/HR/2026/0001", "PDC/HR/2026/0007", "PDC/HR/2025/0040"], "2026")).toBe("PDC/HR/2026/0008");
    expect(nextRefNo(["PDC/HR/2025/0040"], "2027")).toBe("PDC/HR/2027/0001");
  });
  it("names are masked to initials; codes are normalised", () => {
    expect(maskName("Tara Joshi")).toBe("T*** J***");
    expect(maskName("  aarav  kumar mehta ")).toBe("A*** K*** M***");
    expect(normaliseCode(" 7kq3px9m ")).toBe("7KQ3-PX9M");
    expect(normaliseCode("7KQ3-PX9M")).toBe("7KQ3-PX9M");
  });
  it("relieving letter only after the last working day; experience letter any time while leaving; never for not-joining", () => {
    const x = { kind: "leaving" as const, last_day: "2026-12-30", status: "active" as const };
    expect(letterProblem("relieving_letter", x, "2026-12-29")).toMatch(/only after the last working day/);
    expect(letterProblem("relieving_letter", x, "2026-12-30")).toMatch(/only after/);
    expect(letterProblem("relieving_letter", x, "2026-12-31")).toBeNull();
    expect(letterProblem("experience_letter", x, "2026-12-20")).toBeNull();
    expect(letterProblem("experience_letter", { kind: "not_joining", last_day: null, status: "active" }, "2026-12-20")).toMatch(/only for someone who is leaving/);
    expect(letterProblem("experience_letter", null, "2026-12-20")).not.toBeNull();
  });
});

describe("Letters: HMAC verification code", () => {
  it("depends on the secret and on every input; looks like XXXX-XXXX", () => {
    const c = verificationCode(SECRET, "PDC/HR/2026/0001", AARAV, "2026-12-29T10:00:00.000Z");
    expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(verificationCode(SECRET, "PDC/HR/2026/0001", AARAV, "2026-12-29T10:00:00.000Z")).toBe(c);
    expect(verificationCode("another-secret-0123456789-0123456789", "PDC/HR/2026/0001", AARAV, "2026-12-29T10:00:00.000Z")).not.toBe(c);
    expect(verificationCode(SECRET, "PDC/HR/2026/0002", AARAV, "2026-12-29T10:00:00.000Z")).not.toBe(c);
    expect(verificationCode(SECRET, "PDC/HR/2026/0001", "emp_priya", "2026-12-29T10:00:00.000Z")).not.toBe(c);
    // The database's timestamp format gives the same code.
    expect(verificationCode(SECRET, "PDC/HR/2026/0001", AARAV, "2026-12-29 10:00:00+00:00")).toBe(c);
  });
  it("no secret with the live database → issuing is refused; a short secret doesn't count", () => {
    const live = { ...store, mode: "supabase" } as Store;
    expect(() => signingSecret(live, "")).toThrow(/Letter signing isn.t set up/);
    expect(() => signingSecret(live, "short")).toThrow(/Letter signing isn.t set up/);
    expect(signingSecret(live, SECRET)).toBe(SECRET);
  });
  it("/verify: valid code → only type, date, issuer (sample) and the masked name; forged or tampered → not valid", async () => {
    await leave();
    const r = await issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store);
    const ok = await verifyLetterCode(r.verification_code.toLowerCase().replace("-", ""), store);
    expect(ok).toEqual({ valid: true, type: "Experience letter", issued: expect.stringMatching(/2026|2027/), company: "Pravah Demo Company (sample)", name: "A*** M***" });
    expect(Object.keys(ok).sort()).toEqual(["company", "issued", "name", "type", "valid"]);
    // Forged: a well-formed code nobody issued.
    expect(await verifyLetterCode("ABCD-EFGH", store)).toEqual({ valid: false });
    expect(await verifyLetterCode("not a code", store)).toEqual({ valid: false });
    // Tampered: the stored row is edited (another person / reference) — the code no longer matches the HMAC.
    await store.update("issued_documents", r.id, { employee_id: "emp_priya" });
    expect(await verifyLetterCode(r.verification_code, store)).toEqual({ valid: false });
    await store.update("issued_documents", r.id, { employee_id: AARAV, ref_no: "PDC/HR/2026/0999" });
    expect(await verifyLetterCode(r.verification_code, store)).toEqual({ valid: false });
    await store.update("issued_documents", r.id, { ref_no: r.ref_no });
    expect((await verifyLetterCode(r.verification_code, store)).valid).toBe(true);
    // A different secret (e.g. someone without the server's secret computing codes) never verifies.
    expect(await verifyLetterCode(r.verification_code, store, "attacker-secret-0123456789-0123456789")).toEqual({ valid: false });
  });
});

describe("Letters: who may read and issue", () => {
  it("the joiner sees their own, HR all, a manager or buddy none (403)", async () => {
    await leave();
    await issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store);
    expect((await listLetters(AARAV, store)).map((l) => l.employee_id)).toEqual([AARAV]);
    expect(await listLetters("emp_priya", store)).toEqual([]);
    expect(await listLetters("emp_meera", store)).toHaveLength(1);
    const managerId = (await store.get<Employee>("employees", AARAV))!.manager_id!;
    await expect(listLetters(managerId, store)).rejects.toMatchObject({ status: 403 });
    const buddyId = (await store.get<Employee>("employees", AARAV))!.buddy_id!;
    await expect(listLetters(buddyId, store)).rejects.toMatchObject({ status: 403 });
    // Only HR prepares and issues.
    await expect(previewLetter({ actorId: managerId, employeeId: AARAV, type: "experience_letter" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(issueLetter({ actorId: AARAV, employeeId: AARAV, type: "experience_letter" }, store)).rejects.toMatchObject({ status: 403 });
  });
});

describe("Letters: preview → approve & issue", () => {
  it("preview flags unknown placeholders and the relieving-letter date rule; issuing refuses both", async () => {
    const lastDay = addDays(today, 5);
    await leave(lastDay);
    const p = await previewLetter({ actorId: "emp_meera", employeeId: AARAV, type: "relieving_letter", body: "Dear {{name}}, {{bonus}} is paid." }, store);
    expect(p.unknown).toEqual(["bonus"]);
    expect(p.text).toContain("Dear Aarav Mehta, {{bonus}} is paid.");
    expect(p.problem).toMatch(/only after the last working day/);
    expect(p.parts.refNo).toBe(`PDC/HR/${today.slice(0, 4)}/0001`);
    await expect(issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "relieving_letter" }, store)).rejects.toThrow(/only after the last working day/);
    await expect(issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter", body: "Dear {{name}}, {{bonus}} is paid in full today." }, store)).rejects.toThrow(/unknown placeholder \{\{bonus\}\}/);
    expect(await letters()).toEqual([]);
  });
  it("issue: frozen text, numbered, event without the text; both letters complete the exit task; a second issue is 409", async () => {
    const lastDay = addDays(today, 5);
    await leave(lastDay);
    const a = await issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store);
    expect(a.ref_no).toBe(`PDC/HR/${today.slice(0, 4)}/0001`);
    expect(a.task_completed).toBe(false);
    await expect(issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store)).rejects.toMatchObject({ status: 409 });
    // After the last working day: the relieving letter, and the exit task is done in the same write.
    await setToday(addDays(lastDay, 1));
    const b = await issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "relieving_letter" }, store);
    expect(b.ref_no).toBe(`PDC/HR/${addDays(lastDay, 1).slice(0, 4)}/${addDays(lastDay, 1).slice(0, 4) === today.slice(0, 4) ? "0002" : "0001"}`);
    expect(b.task_completed).toBe(true);
    const task = (await store.all<Task>("tasks")).find((t) => t.id === `${AARAV}__exit_letter`)!;
    expect(task.status).toBe("completed");
    const rows = await letters();
    expect(rows).toHaveLength(2);
    expect(rows.find((l) => l.type === "relieving_letter")!.body).toContain("Dear Aarav Mehta");
    const events = (await store.all<{ action: string; after: Record<string, unknown> }>("events")).filter((e) => e.action === "letter.issued");
    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(e.after).toMatchObject({ email: "simulated" });
      expect(JSON.stringify(e.after)).not.toContain("Dear");
    }
  });
  it("the stored letter never changes when the template changes later (frozen at issue)", async () => {
    await leave();
    await issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter", body: "To whom it may concern, {{name}} worked here as {{role}}." }, store);
    const before = (await letters())[0].body;
    await previewLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter", body: "Totally different text for {{name}} now." }, store);
    expect((await letters())[0].body).toBe(before);
  });
  it("two HR clicks at once: the store write is atomic — the second one conflicts and nothing extra is written", async () => {
    await leave();
    const results = await Promise.allSettled([
      issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store),
      issueLetter({ actorId: "emp_meera", employeeId: AARAV, type: "experience_letter" }, store),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    expect(await letters()).toHaveLength(1);
  });
});
