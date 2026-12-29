// Policy acknowledgements (versioned) and pre-joining documents (status only).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import { EXPECTED_PROGRESS } from "@/data/seed";
import { nudgeCandidates } from "@/lib/agentRules";
import { ackOf, ackTaskId, missingAcknowledgements } from "@/lib/policyAcks";
import { prejoinChecklist, prejoinMove } from "@/lib/prejoin";
import { updateTaskStatus } from "@/lib/server/actions";
import { raiseExit } from "@/lib/server/exits";
import { acknowledgePolicy, publishPolicyVersion } from "@/lib/server/policies";
import { setPrejoinStatus } from "@/lib/server/prejoin";
import { freshMemory, loadSnapshot, memoryStore, StoreConflict, type Store } from "@/lib/server/store";
import type { Task } from "@/lib/types";
import { joinerSummary } from "@/lib/views";
import { POST as prejoinPost } from "@/app/api/prejoin/route";

let store: Store;
let today: string;
beforeEach(async () => {
  store = memoryStore(freshMemory());
  today = String((await store.all<{ today: string }>("app_clock"))[0].today).slice(0, 10);
});
const tasks = () => store.all<Task>("tasks");
const snap = () => loadSnapshot(store);

describe("Policy acknowledgements: versions", () => {
  it("at seed every policy is v1, acknowledged through the knowledge check; Sneha's are missing (overdue)", async () => {
    const rows = missingAcknowledgements(await snap());
    const posh = rows.find((r) => r.doc_id === "doc_posh")!;
    expect(posh).toMatchObject({ version: 1, acked: 4, required: 5 });
    expect(posh.missing.map((m) => m.employee.id)).toEqual(["emp_sneha"]);
    expect(posh.missing[0].overdue).toBe(true);
  });

  it("publishing v2: everyone who acknowledged v1 gets “Acknowledge … v2” (due in 7 days); nobody else; brief seed untouched before", async () => {
    const before = await snap();
    for (const [id, want] of Object.entries(EXPECTED_PROGRESS)) expect(joinerSummary(before, before.employees.find((e) => e.id === id)!).progress).toBe(want);
    const r = await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "IC email address changed" }, store);
    expect(r).toMatchObject({ version: 2, ack_tasks: 4, superseded: 0 });
    const acks = (await tasks()).filter((t) => ackOf(t)?.doc_id === "doc_posh");
    expect(acks.map((t) => t.employee_id).sort()).toEqual(["emp_aarav", "emp_kabir", "emp_priya", "emp_rohan"]);
    for (const t of acks) {
      expect(ackOf(t)).toEqual({ doc_id: "doc_posh", version: 2 });
      expect(t).toMatchObject({ title: "Acknowledge POSH overview v2", owner_role: "joiner", mandatory: true, status: "not_started", due_date: addDays(today, 7), origin: "policy_ack" });
    }
    const s = await snap();
    expect(s.policy_versions).toEqual([expect.objectContaining({ id: "doc_posh@v2", version: 2, note: "IC email address changed", published_by: "emp_meera", published_on: today })]);
    const posh = missingAcknowledgements(s).find((m) => m.doc_id === "doc_posh")!;
    expect(posh).toMatchObject({ version: 2, acked: 0, required: 4, note: "IC email address changed" });
  });

  it("the joiner acknowledges: version + time recorded (task + event); only they can; a plain status tick is refused", async () => {
    await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "IC email address changed" }, store);
    const id = ackTaskId("emp_aarav", "doc_posh", 2);
    await expect(updateTaskStatus({ actorId: "emp_aarav", taskId: id, status: "completed" }, store)).rejects.toThrow(/I acknowledge/);
    await expect(acknowledgePolicy({ actorId: "emp_meera", taskId: id }, store)).rejects.toMatchObject({ status: 403 });
    await expect(acknowledgePolicy({ actorId: "emp_priya", taskId: id }, store)).rejects.toMatchObject({ status: 403 });
    const r = await acknowledgePolicy({ actorId: "emp_aarav", taskId: id }, store);
    expect(r).toMatchObject({ ok: true, version: 2 });
    const t = (await tasks()).find((x) => x.id === id)!;
    expect(t).toMatchObject({ status: "completed", verified_by: "emp_aarav" });
    expect(String(t.completed_at).slice(0, 10)).toBe(today);
    const ev = (await store.all<{ action: string; after: Record<string, unknown> }>("events")).find((e) => e.action === "policy.acknowledged")!;
    expect(ev.after).toMatchObject({ doc_id: "doc_posh", version: 2, employee_id: "emp_aarav" });
    expect(missingAcknowledgements(await snap()).find((m) => m.doc_id === "doc_posh")).toMatchObject({ acked: 1, required: 4 });
  });

  it("v3: whoever acknowledged v1 or v2 gets a v3 task; an open v2 task is closed as superseded", async () => {
    await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "IC email address changed" }, store);
    await acknowledgePolicy({ actorId: "emp_aarav", taskId: ackTaskId("emp_aarav", "doc_posh", 2) }, store);
    const r = await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "Inquiry timeline clarified" }, store);
    expect(r).toMatchObject({ version: 3, ack_tasks: 4, superseded: 3 });
    const all = await tasks();
    expect(all.find((t) => t.id === ackTaskId("emp_priya", "doc_posh", 2))!.status).toBe("not_needed");
    expect(all.find((t) => t.id === ackTaskId("emp_aarav", "doc_posh", 2))!.status).toBe("completed");
    expect(all.filter((t) => ackOf(t)?.version === 3).map((t) => t.employee_id).sort()).toEqual(["emp_aarav", "emp_kabir", "emp_priya", "emp_rohan"]);
    await expect(acknowledgePolicy({ actorId: "emp_priya", taskId: ackTaskId("emp_priya", "doc_posh", 2) }, store)).rejects.toMatchObject({ status: 409 });
  });

  it("only HR publishes; a leaver gets no new task; the same version twice at once conflicts (nothing written)", async () => {
    await expect(publishPolicyVersion({ actorId: "emp_rahul", docId: "doc_posh", note: "x changed" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(publishPolicyVersion({ actorId: "emp_meera", docId: "doc_learn_cs", note: "x changed" }, store)).rejects.toMatchObject({ status: 404 });
    await raiseExit({ actorId: "emp_meera", employeeId: "emp_rohan", kind: "leaving", reason: "personal", lastDay: addDays(today, 10) }, store);
    const r = await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "IC email address changed" }, store);
    expect(r.ack_tasks).toBe(3);
    expect((await tasks()).some((t) => t.id === ackTaskId("emp_rohan", "doc_posh", 2))).toBe(false);
    await expect(store.publishPolicy({ version: { id: "doc_posh@v2", doc_id: "doc_posh", version: 2, note: "again", published_by: "emp_meera", published_on: today }, taskUpdates: [], taskInserts: [], events: [] })).rejects.toBeInstanceOf(StoreConflict);
  });

  it("the Follow-up agent drafts a reminder after 3 days (for approval), not before", async () => {
    await publishPolicyVersion({ actorId: "emp_meera", docId: "doc_posh", note: "IC email address changed" }, store);
    const reminders = (s: Awaited<ReturnType<typeof snap>>) => nudgeCandidates(s, s.employees.find((e) => e.id === "emp_priya")!).filter((c) => c.reason === "policy_ack");
    expect(reminders(await snap())).toEqual([]);
    await store.update("app_clock", 1, { today: addDays(today, 3) });
    const [c] = reminders(await snap());
    expect(c).toMatchObject({ agent: "nudge", kind: "reminder", recipient_id: "emp_priya", task_id: ackTaskId("emp_priya", "doc_posh", 2) });
    expect(c.template).toContain("I acknowledge");
  });
});

describe("Pre-joining documents: status only", () => {
  it("defaults to not submitted; joiner submits, HR checks the original; the joiner can't undo a check", async () => {
    expect(prejoinChecklist((await snap()).prejoin_docs, "emp_kabir").items.every((i) => i.status === "not_submitted")).toBe(true);
    await setPrejoinStatus({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "pan", expected: "not_submitted", status: "submitted" }, store);
    await setPrejoinStatus({ actorId: "emp_meera", employeeId: "emp_kabir", kind: "pan", expected: "submitted", status: "checked" }, store);
    const list = prejoinChecklist((await snap()).prejoin_docs, "emp_kabir");
    expect(list.items.find((i) => i.kind === "pan")).toMatchObject({ status: "checked", row: { checked_by: "emp_meera", checked_on: today } });
    expect(list.checked).toBe(1);
    await expect(setPrejoinStatus({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "pan", expected: "checked", status: "submitted" }, store)).rejects.toThrow(/already checked/);
    expect(prejoinMove("joiner", "not_submitted", "checked")).toBe(false);
  });
  it("only the joiner and HR; a stale click is 409", async () => {
    await expect(setPrejoinStatus({ actorId: "emp_rahul", employeeId: "emp_kabir", kind: "pan", expected: "not_submitted", status: "submitted" }, store)).rejects.toMatchObject({ status: 403 });
    await expect(setPrejoinStatus({ actorId: "emp_priya", employeeId: "emp_kabir", kind: "pan", expected: "not_submitted", status: "submitted" }, store)).rejects.toMatchObject({ status: 403 });
    await setPrejoinStatus({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "id_proof", expected: "not_submitted", status: "submitted" }, store);
    await expect(setPrejoinStatus({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "id_proof", expected: "not_submitted", status: "submitted" }, store)).rejects.toMatchObject({ status: 409 });
  });
  it("no document numbers or files are stored: the API refuses extra fields, the store and the table have no such column", async () => {
    const res = await prejoinPost(new Request("http://x/api/prejoin", { method: "POST", body: JSON.stringify({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "pan", expected: "not_submitted", status: "submitted", number: "ABCDE1234F" }) }));
    expect(res.status).toBe(400);
    expect((await snap()).prejoin_docs).toEqual([]);
    await expect(store.prejoinWrite({ id: "emp_kabir__pan", expected: "not_submitted", row: { id: "emp_kabir__pan", employee_id: "emp_kabir", kind: "pan", status: "submitted", number: "ABCDE1234F" }, event: { actor: "emp_kabir", action: "x", entity: "employee", entity_id: "emp_kabir", before: null, after: null, source: null, on_date: today } })).rejects.toThrow(/no column number/);
    const sql = readFileSync("supabase/migrations/016_documents.sql", "utf8");
    const table = sql.slice(sql.indexOf("create table if not exists prejoin_documents"), sql.indexOf(");", sql.indexOf("create table if not exists prejoin_documents")));
    expect(table).not.toMatch(/number|file|scan|url|pan_no|account/i);
    const ok = await prejoinPost(new Request("http://x/api/prejoin", { method: "POST", body: JSON.stringify({ actorId: "emp_kabir", employeeId: "emp_kabir", kind: "pan", expected: "not_submitted", status: "submitted" }) }));
    expect(ok.status).toBe(200);
  });
});
