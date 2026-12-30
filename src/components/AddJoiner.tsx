"use client";
// HR "Add new joiner" form + the list of demo joiners (removable between rehearsals).
import { Loader2, Trash2, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate, diffDays } from "@/lib/dates";
import { nextWorkingDay } from "@/lib/meetings";
import { matchTemplate } from "@/lib/journey";
import type { Employee, Snapshot } from "@/lib/types";
import { Section } from "./ui";

const field = "block space-y-1";

export function AddJoiner({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { post } = useData();
  const departments = useMemo(() => [...new Set(snap.employees.map((e) => e.department))].sort(), [snap.employees]);
  const managers = snap.employees.filter((e) => e.role === "manager");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("Product");
  const [designation, setDesignation] = useState("Associate Product Manager");
  const [managerId, setManagerId] = useState(() => managers.find((m) => m.department === "Product")?.id ?? managers[0]?.id ?? "");
  const [buddyId, setBuddyId] = useState<string>(() => snap.employees.find((e) => e.role === "buddy" && e.department === "Product")?.id ?? "");
  // Default: the next working day (never a weekend or a holiday).
  const [joiningDate, setJoiningDate] = useState(() => nextWorkingDay(snap.today));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const buddies = snap.employees.filter((e) => e.role === "buddy" && e.department === department);
  const deptManagers = managers.filter((m) => m.department === department);
  const template = designation.trim() ? matchTemplate({ department, designation }, snap.templates) : null;
  const until = diffDays(snap.today, joiningDate);
  const demo = snap.employees.filter((e) => e.demo_added);

  const changeDept = (d: string) => {
    setDepartment(d);
    setBuddyId(snap.employees.find((e) => e.role === "buddy" && e.department === d)?.id ?? "");
    const m = managers.find((x) => x.department === d);
    if (m) setManagerId(m.id);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      const res = await post<{ joiner: Employee; template: { name: string }; tasks: number }>("/api/joiners", { actorId: me.id, name, department, designation, managerId, buddyId: buddyId || null, joiningDate });
      setDone(`Added ${res.joiner.name}: “${res.template.name}”, ${res.tasks} tasks. The agents are checking pre-joining readiness now.`);
      setName("");
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setErr(null);
    try {
      await post(`/api/joiners/${id}`, { actorId: me.id });
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  return (
    <Section title="Add new joiner" subtitle="Add a person — the Journey agent builds their 90-day plan" icon={UserPlus} info="add_joiner" id="add-joiner">
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={field}>
          <span className="label">Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tara Kulkarni" required minLength={2} maxLength={60} />
        </label>
        <label className={field}>
          <span className="label">Joining date</span>
          <input className="input" type="date" value={joiningDate} min={snap.today} onChange={(e) => setJoiningDate(e.target.value)} required />
          <span className="meta block">{until > 0 ? `In ${until} day${until === 1 ? "" : "s"} (simulated)` : until === 0 ? "Today" : ""}</span>
        </label>
        <label className={field}>
          <span className="label">Department</span>
          <input className="input" list="departments" value={department} onChange={(e) => changeDept(e.target.value)} required maxLength={40} />
          <datalist id="departments">
            {departments.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </label>
        <label className={field}>
          <span className="label">Designation</span>
          <input className="input" value={designation} onChange={(e) => setDesignation(e.target.value)} required maxLength={60} />
        </label>
        <label className={field}>
          <span className="label">Hiring manager</span>
          <select className="select w-full py-2" value={managerId} onChange={(e) => setManagerId(e.target.value)} required>
            {(deptManagers.length ? deptManagers : managers).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.department}
              </option>
            ))}
            {deptManagers.length > 0 &&
              managers
                .filter((m) => m.department !== department)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.department}
                  </option>
                ))}
          </select>
        </label>
        <label className={field}>
          <span className="label">Buddy ({department || "department"})</span>
          <select className="select w-full py-2" value={buddyId} onChange={(e) => setBuddyId(e.target.value)}>
            {buddies.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {b.designation}
              </option>
            ))}
            <option value="">{buddies.length ? "No buddy yet" : "No buddy in this department"}</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={busy || name.trim().length < 2}>
            {busy ? <Loader2 className="spin h-4 w-4" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />} Add joiner
          </button>
          {template && (
            <span className="meta">
              Template: <b className="font-semibold text-fg">{template.name}</b>
            </span>
          )}
        </div>
      </form>
      {err && <p className="mt-3 text-[14px] font-semibold text-bad" role="alert">{err}</p>}
      {done && <p className="mt-3 rounded-[10px] border-2 border-edge bg-ok-soft px-3 py-2 text-[14px]" role="status">{done}</p>}

      {demo.length > 0 && (
        <div className="mt-5 border-t-[1.5px] border-line pt-4">
          <div className="label mb-2">Added through this form ({demo.length})</div>
          <ul className="space-y-2">
            {demo.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-2 text-[14px]">
                <b className="font-semibold">{j.name}</b>
                <span className="meta">
                  {j.department} · joins {j.joining_date ? formatDate(j.joining_date) : "—"}
                </span>
                <button type="button" className="btn btn-sm ml-auto" onClick={() => remove(j.id)}>
                  <Trash2 className="h-4 w-4" aria-hidden /> Remove demo joiner
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
