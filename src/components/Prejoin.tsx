"use client";
// Pre-joining documents: a status checklist (not submitted / submitted / HR checked original). No uploads, no numbers.
// The joiner marks a document ready; HR ticks "checked original" after seeing it in person.
import { BadgeCheck, Circle, CircleDot, IdCard } from "lucide-react";
import { useState } from "react";
import { useData } from "@/lib/client/data";
import { formatDate } from "@/lib/dates";
import { exitOf } from "@/lib/exits";
import { PREJOIN_NOTE, PREJOIN_STATUS_LABEL, prejoinChecklist } from "@/lib/prejoin";
import type { Employee, PrejoinKind, PrejoinStatus, Snapshot } from "@/lib/types";
import { Section } from "./ui";

const ICON: Record<PrejoinStatus, typeof Circle> = { not_submitted: Circle, submitted: CircleDot, checked: BadgeCheck };
const TINT: Record<PrejoinStatus, string> = { not_submitted: "bg-neutral-soft", submitted: "bg-warn-soft", checked: "bg-ok-soft" };

function useSetStatus(me: Employee) {
  const { post } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = async (employeeId: string, kind: PrejoinKind, expected: PrejoinStatus, status: PrejoinStatus) => {
    setBusy(`${employeeId}:${kind}`);
    setErr(null);
    try {
      await post("/api/prejoin", { actorId: me.id, employeeId, kind, expected, status });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return { busy, err, set };
}

function StatusChip({ status }: { status: PrejoinStatus }) {
  const I = ICON[status];
  return (
    <span className={`chip normal-case tracking-normal ${TINT[status]}`}>
      <I className="h-3.5 w-3.5" aria-hidden /> {PREJOIN_STATUS_LABEL[status]}
    </span>
  );
}

/** The joiner's own checklist (pre-joining and the first weeks). */
export function MyPrejoinDocs({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { busy, err, set } = useSetStatus(me);
  const list = prejoinChecklist(snap.prejoin_docs, me.id);
  return (
    <Section title="Documents for joining" subtitle={`${list.checked} of ${list.items.length} checked by HR · bring the originals on Day 1`} icon={IdCard} id="joining-documents">
      <p className="mb-3 rounded-[10px] border-2 border-edge bg-accent-soft px-3 py-2 text-[14px] font-medium">{PREJOIN_NOTE} Don&apos;t type any numbers or upload anything here.</p>
      <ul className="divide-y-[1.5px] divide-line">
        {list.items.map((i) => (
          <li key={i.kind} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-medium">{i.label}</span>
            <span className="flex flex-wrap items-center gap-2">
              <StatusChip status={i.status} />
              {i.status === "not_submitted" && (
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => set(me.id, i.kind, "not_submitted", "submitted")}>
                  Mark as submitted
                </button>
              )}
              {i.status === "submitted" && (
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => set(me.id, i.kind, "submitted", "not_submitted")}>
                  Undo
                </button>
              )}
              {i.status === "checked" && i.row?.checked_on && <span className="meta">on {formatDate(i.row.checked_on)}</span>}
            </span>
          </li>
        ))}
      </ul>
      {err && <p className="mt-2 font-medium text-bad" role="alert">{err}</p>}
    </Section>
  );
}

/** HR: every joiner's checklist, with "Checked original" on what's been submitted. */
export function PrejoinDocsDesk({ snap, me }: { snap: Snapshot; me: Employee }) {
  const { busy, err, set } = useSetStatus(me);
  // Active joiners only: someone leaving or not joining has no documents left to bring.
  const joiners = snap.employees.filter((e) => e.role === "joiner" && !exitOf(snap, e.id)).sort((a, b) => String(b.joining_date).localeCompare(String(a.joining_date)));
  return (
    <Section title="Pre-joining documents" subtitle="ID proof, PAN, address proof, education, bank details — status only; tick “Checked original” after seeing it in person" icon={IdCard} id="pre-joining-documents">
      <p className="mb-3 rounded-[10px] border-2 border-edge bg-accent-soft px-3 py-2 text-[14px] font-medium">{PREJOIN_NOTE}</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Pre-joining documents by joiner">
        <table className="w-full min-w-[720px] text-left text-[14px]">
          <thead>
            <tr className="border-b-2 border-edge">
              <th scope="col" className="py-1.5 pr-3">Joiner</th>
              {prejoinChecklist([], "x").items.map((i) => (
                <th key={i.kind} scope="col" className="py-1.5 pr-3">
                  {i.label.replace(" (for salary)", "")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {joiners.map((j) => {
              const list = prejoinChecklist(snap.prejoin_docs, j.id);
              return (
                <tr key={j.id} className="border-b border-hairline align-top">
                  <th scope="row" className="py-2 pr-3 font-medium">
                    {j.name}
                    <span className="meta block font-normal">
                      {list.checked}/{list.items.length} checked
                    </span>
                  </th>
                  {list.items.map((i) => (
                    <td key={i.kind} className="py-2 pr-3">
                      <div className="flex flex-col items-start gap-1">
                        <StatusChip status={i.status} />
                        {i.status === "submitted" && (
                          <button type="button" className="btn btn-sm" disabled={busy !== null} aria-label={`Checked original: ${i.label}, ${j.name}`} onClick={() => set(j.id, i.kind, "submitted", "checked")}>
                            Checked original
                          </button>
                        )}
                        {i.status === "checked" && (
                          <button type="button" className="text-[13px] underline underline-offset-2" disabled={busy !== null} aria-label={`Undo check: ${i.label}, ${j.name}`} onClick={() => set(j.id, i.kind, "checked", "submitted")}>
                            Undo
                          </button>
                        )}
                      </div>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {err && <p className="mt-2 font-medium text-bad" role="alert">{err}</p>}
    </Section>
  );
}
