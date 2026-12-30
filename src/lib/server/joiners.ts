// HR "Add new joiner": the Journey agent's template choice turns into a dated, owned task list.
// "Remove demo joiner" undoes it (only for joiners added through the form), so rehearsals need no db:reset.
import { meetingsFor, placeWithoutClashes } from "@/lib/meetings";
import { simulatedCheckins } from "@/data/arrivalSeed";
import "server-only";
import { addDays } from "@/lib/dates";
import { fitToToday, generateTasks, matchTemplate } from "@/lib/journey";
import type { Employee, JourneyTemplate, Meeting, TemplateActivity } from "@/lib/types";
import { ActionError, getToday, logEvent } from "./actions";
import { getStore, type Store } from "./store";

export interface NewJoiner {
  actorId: string;
  name: string;
  department: string;
  designation: string;
  managerId: string;
  buddyId: string | null;
  joiningDate: string;
  /** Exit-flow demo only: a joiner who started this many days ago (their earlier tasks are marked done as demo history). */
  startedDaysAgo?: number;
  source?: string;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 20) || "joiner";

export async function addJoiner(input: NewJoiner, store: Store = getStore()) {
  const [employees, templates, activities, today] = await Promise.all([
    store.all<Employee>("employees"),
    store.all<JourneyTemplate>("journey_templates"),
    store.all<TemplateActivity>("template_activities"),
    getToday(store),
  ]);
  const actor = employees.find((e) => e.id === input.actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr") throw new ActionError("Only HR can add joiners", 403);
  const manager = employees.find((e) => e.id === input.managerId && e.role === "manager");
  if (!manager) throw new ActionError("Pick a hiring manager", 400);
  const buddy = input.buddyId ? employees.find((e) => e.id === input.buddyId && e.role === "buddy") : null;
  if (input.buddyId && !buddy) throw new ActionError("Pick a buddy from the list", 400);
  if (buddy && buddy.department !== input.department) throw new ActionError(`${buddy.name} isn't in ${input.department}`, 400);
  const started = input.startedDaysAgo ?? 0;
  if (started && (started < 1 || started > 60)) throw new ActionError("A demo joiner can have started 1–60 days ago", 400);
  const joiningDate = started ? addDays(today, -started) : input.joiningDate;
  if (!started && joiningDate < today) throw new ActionError("The joining date can't be in the past", 400);
  const name = input.name.trim().replace(/\s+/g, " ");
  if (employees.some((e) => e.name.toLowerCase() === name.toLowerCase())) throw new ActionError(`${name} already exists`, 409);
  const hr = employees.find((e) => e.role === "hr");
  if (!hr) throw new ActionError("No HR partner in the data", 500);

  const joiner: Employee = {
    id: `emp_${slug(name)}_${crypto.randomUUID().slice(0, 4)}`,
    name,
    department: input.department.trim(),
    designation: input.designation.trim(),
    manager_id: manager.id,
    buddy_id: buddy?.id ?? null,
    joining_date: joiningDate,
    role: "joiner",
    email: `${slug(name.split(" ")[0])}@acevector.example`,
    demo_added: true,
  };

  // Journey agent: pick the template, then generate every task with owner and due date.
  const template = matchTemplate(joiner, templates);
  const generated = generateTasks(joiner, activities.filter((a) => a.template_id === template.id), hr.id);
  // Started in the past (exit-flow demo): work due more than 2 days ago is demo history, marked done on its due date.
  const tasks = started
    ? generated.map((t) => (t.due_date < addDays(today, -2) ? { ...t, status: "completed" as const, completed_at: `${t.due_date}T10:00:00.000Z`, verified_by: t.verify !== "none" ? "seed" : null, verified_at: t.verify !== "none" ? `${t.due_date}T10:00:00.000Z` : null } : t))
    : fitToToday(generated, today, joiner.joining_date!);

  await store.insert("employees", [joiner as unknown as Record<string, unknown>]);
  await store.insert("tasks", tasks as unknown as Record<string, unknown>[]);
  // Their first-90-day meetings (HR session, buddy lunch, 1:1s, check-ins), created today.
  // Placed so nobody ends up double-booked (also their own day-0 / day-1 meetings when they join on a Friday or weekend).
  const people = [...employees, joiner];
  const booked = await store.all<Meeting>("meetings");
  await store.insert("meetings", placeWithoutClashes(meetingsFor(joiner, tasks, people, today, today), booked, people) as unknown as Record<string, unknown>[]);
  // A demo joiner who "started" earlier also gets SIMULATED on-time check-ins (the HRMS feed in real life).
  if (started) {
    const rows = simulatedCheckins(joiner.id, joiner.joining_date!, today);
    if (rows.length) await store.insert("arrival_checkins", rows as unknown as Record<string, unknown>[]);
  }
  // Onboarding pod: someone from the same joining week with room (preferring another department), else a new pod.
  const { addToPod } = await import("./pods");
  const podId = await addToPod(joiner, store);
  await logEvent(store, {
    actor: actor.id,
    action: "joiner.added",
    entity: "employee",
    entity_id: joiner.id,
    after: { name: joiner.name, employee_id: joiner.id, department: joiner.department, template: template.name, tasks: tasks.length, joining_date: joiner.joining_date, pod_id: podId, ...(started ? { demo_started_days_ago: started } : {}) },
    source: input.source,
  });
  return { joiner, template: { id: template.id, name: template.name }, tasks: tasks.length };
}

export async function removeJoiner(input: { actorId: string; employeeId: string; source?: string }, store: Store = getStore()) {
  const employees = await store.all<Employee>("employees");
  const actor = employees.find((e) => e.id === input.actorId);
  const joiner = employees.find((e) => e.id === input.employeeId);
  if (!actor) throw new ActionError("Unknown person", 404);
  if (actor.role !== "hr") throw new ActionError("Only HR can remove joiners", 403);
  if (!joiner) throw new ActionError("Joiner not found", 404);
  if (!joiner.demo_added) throw new ActionError("Only joiners added through the form can be removed", 403);
  await store.remove("employees", joiner.id); // tasks, feedback and proposals go with them
  await logEvent(store, { actor: actor.id, action: "joiner.removed", entity: "employee", entity_id: joiner.id, before: { name: joiner.name }, after: { name: joiner.name }, source: input.source });
  return { id: joiner.id };
}
