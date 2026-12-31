// HRMS new-hire events (server): map → validate → the existing add-joiner path (the Journey agent's template matched
// by department + designation → dated, owned tasks and first-90-day meetings) → the AI pre-joining pack (rules if the
// AI is off) → manager & buddy call slots proposed for approval → a Coordinator run for the new joiner. Every step is
// recorded on the event and shown to HR. The nightly reset empties hrms_events and the joiners they created.
import "server-only";
import type { LlmProvider } from "@/lib/assistant/llm-types";
import { addDays, formatDate } from "@/lib/dates";
import { HRMS_SECRET_ENV, normaliseDepartment, PLATFORM_LABEL, PLATFORMS, SAMPLE_EVENTS, toStandard, type Platform, type StandardHire } from "@/lib/hrms";
import { DRAFT_META } from "@/lib/prejoinPack";
import type { Employee } from "@/lib/types";
import { ActionError, getToday, logEvent } from "./actions";
import { addJoiner } from "./joiners";
import { getStore, type Store } from "./store";

export interface HrmsStep {
  step: string;
  ok: boolean;
  detail: string;
}
export interface HrmsEvent {
  id: string;
  platform: Platform;
  external_id: string | null;
  payload: StandardHire | Record<string, unknown>;
  status: "done" | "failed";
  steps: HrmsStep[];
  joiner_id: string | null;
  simulated: boolean;
  created_at: string;
}

const HR_ACTOR = "emp_meera";

/** The manager: by email, then by full name, then the department's only manager. */
function findManager(people: Employee[], hire: StandardHire, department: string): Employee | null {
  const managers = people.filter((e) => e.role === "manager");
  const m = hire.manager.trim().toLowerCase();
  return (
    managers.find((e) => e.email?.toLowerCase() === m) ??
    managers.find((e) => e.name.toLowerCase() === m) ??
    (managers.filter((e) => e.department === department).length === 1 ? managers.find((e) => e.department === department)! : null)
  );
}
/** A buddy from the department, preferring the manager's own team. */
const findBuddy = (people: Employee[], department: string, managerId: string) => {
  const buddies = people.filter((e) => e.role === "buddy" && e.department === department);
  return buddies.find((b) => b.manager_id === managerId) ?? buddies[0] ?? null;
};

export async function ingestNewHire(
  input: { platform: Platform; raw: unknown; simulated?: boolean; joiningDate?: string },
  store: Store = getStore(),
  deps: { llm?: LlmProvider; runAgents?: boolean } = {},
): Promise<HrmsEvent> {
  const steps: HrmsStep[] = [];
  const ev: HrmsEvent = { id: `hrms_${crypto.randomUUID().slice(0, 12)}`, platform: input.platform, external_id: null, payload: {}, status: "failed", steps, joiner_id: null, simulated: !!input.simulated, created_at: new Date().toISOString() };
  const save = async () => {
    await store.insert("hrms_events", [ev as unknown as Record<string, unknown>]).catch(() => undefined);
    return ev;
  };
  const mapped = toStandard(input.platform, input.raw);
  if (!mapped.ok) {
    steps.push({ step: "Received", ok: false, detail: `${PLATFORM_LABEL[input.platform]} event rejected: ${mapped.errors.join("; ")}` });
    throw Object.assign(new ActionError(`Invalid ${PLATFORM_LABEL[input.platform]} payload: ${mapped.errors.join("; ")}`, 400), { event: await save() });
  }
  const hire = { ...mapped.hire, ...(input.joiningDate ? { joiningDate: input.joiningDate } : {}) };
  ev.payload = hire;
  ev.external_id = hire.externalId ?? null;
  const department = normaliseDepartment(hire.department);
  steps.push({ step: "Received", ok: true, detail: `${PLATFORM_LABEL[input.platform]} event mapped to the standard payload: ${hire.name}, ${hire.designation}, ${department}, joins ${formatDate(hire.joiningDate)} (${hire.location})` });

  const people = await store.all<Employee>("employees");
  const manager = findManager(people, hire, department);
  if (!manager) {
    steps.push({ step: "Manager", ok: false, detail: `No AceVector manager matches “${hire.manager}”` });
    throw Object.assign(new ActionError(`No manager matches “${hire.manager}”`, 422), { event: await save() });
  }
  const buddy = findBuddy(people, department, manager.id);
  steps.push({ step: "Manager & buddy", ok: true, detail: `${manager.name}${buddy ? `; buddy ${buddy.name}` : "; no buddy in this department yet"}` });

  let res: Awaited<ReturnType<typeof addJoiner>>;
  try {
    res = await addJoiner({ actorId: HR_ACTOR, name: hire.name, department, designation: hire.designation, managerId: manager.id, buddyId: buddy?.id ?? null, joiningDate: hire.joiningDate, source: `hrms:${input.platform}` }, store);
  } catch (e) {
    steps.push({ step: "Joiner", ok: false, detail: (e as Error).message });
    throw Object.assign(e instanceof ActionError ? e : new ActionError((e as Error).message, 500), { event: await save() });
  }
  ev.joiner_id = res.joiner.id;
  steps.push({ step: "Joiner created", ok: true, detail: `${res.joiner.name} (${res.joiner.id}) through the add-joiner path` });
  steps.push({ step: "Plan", ok: true, detail: `“${res.template.name}” matched by department + designation: ${res.tasks} dated tasks with owners` });

  const { generatePack } = await import("./prejoinPack");
  try {
    const pack = await generatePack({ actorId: "agent:journey", joinerId: res.joiner.id, source: `hrms:${input.platform}` }, store, deps.llm);
    const ai = pack.drafts.filter((d) => d.generated_by === "llm").length;
    steps.push({ step: "Pre-joining pack", ok: true, detail: `${pack.drafts.length} drafts (${pack.drafts.map((d) => DRAFT_META[d.kind].title.toLowerCase()).join(", ")}): ${ai ? `${ai} written by the AI` : "written by the rules"}${pack.reason ? ` — ${pack.reason}` : ""}; a person approves each` });
  } catch (e) {
    steps.push({ step: "Pre-joining pack", ok: false, detail: (e as Error).message });
  }
  const meetings = (await store.all<{ joiner_id: string }>("meetings")).filter((m) => m.joiner_id === res.joiner.id).length;
  steps.push({ step: "Meetings", ok: true, detail: `${meetings} first-90-day meetings placed without clashes; manager & buddy call slots proposed for ${manager.name.split(" ")[0]}'s approval` });

  if (deps.runAgents !== false) {
    try {
      const { runAgents } = await import("./agents");
      const run = await runAgents({ trigger: "new_joiner", actorId: HR_ACTOR, joinerIds: [res.joiner.id], detail: `${res.joiner.name} (from ${PLATFORM_LABEL[input.platform]})` }, store, deps.llm);
      steps.push({ step: "Agents", ok: true, detail: `Coordinator run for ${res.joiner.name.split(" ")[0]}: ${run.created} new proposal${run.created === 1 ? "" : "s"} for a person to approve` });
    } catch (e) {
      steps.push({ step: "Agents", ok: false, detail: (e as Error).message });
    }
  }
  ev.status = "done";
  await save();
  await logEvent(store, { actor: HR_ACTOR, action: "hrms.new_hire", entity: "employee", entity_id: res.joiner.id, after: { employee_id: res.joiner.id, name: res.joiner.name, platform: input.platform, simulated: !!input.simulated, template: res.template.name } });
  return ev;
}

/** HR: is the endpoint configured (never the value), and the latest events. */
export async function hrmsView(input: { actorId: string }, store: Store = getStore()) {
  const people = await store.all<Employee>("employees");
  const me = people.find((e) => e.id === input.actorId);
  if (!me || me.role !== "hr") throw new ActionError("The HRMS integration is for HR", 403);
  const events = await store.all<HrmsEvent>("hrms_events").catch(() => [] as HrmsEvent[]);
  return {
    configured: !!process.env[HRMS_SECRET_ENV],
    endpoint: "/api/integrations/hrms/new-hire?platform=<keka|darwinbox|greythr|bamboohr|standard>",
    header: "x-hrms-secret",
    platforms: PLATFORMS.filter((p) => p !== "standard").map((p) => PLATFORM_LABEL[p]),
    events: events.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 5),
  };
}

/** "Simulate new hire": a sample event built on the server (no secret needed), joining 12 days from the demo's today. */
export async function simulateNewHire(input: { actorId: string }, store: Store = getStore(), deps: { llm?: LlmProvider; runAgents?: boolean } = {}) {
  const people = await store.all<Employee>("employees");
  const me = people.find((e) => e.id === input.actorId);
  if (!me || me.role !== "hr") throw new ActionError("Only HR can simulate a new hire", 403);
  const today = await getToday(store);
  const taken = new Set(people.map((e) => e.name.toLowerCase()));
  const pick = (Object.entries(SAMPLE_EVENTS) as [Exclude<Platform, "standard">, Record<string, unknown>][]).find(([p, raw]) => {
    const m = toStandard(p, raw);
    return m.ok && !taken.has(m.hire.name.toLowerCase());
  });
  if (!pick) throw new ActionError("All sample hires are already in the demo — the nightly reset removes them", 409);
  return ingestNewHire({ platform: pick[0], raw: pick[1], simulated: true, joiningDate: addDays(today, 12) }, store, deps);
}
