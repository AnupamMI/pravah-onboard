// Pre-joining documents: a STATUS checklist only. Pravah never stores a file, a document number or a scan — the joiner
// says a document is ready (submitted) and HR ticks "checked the original" in person. No row = not submitted.
import type { PrejoinDoc, PrejoinKind, PrejoinStatus } from "./types";

export const PREJOIN_KINDS: PrejoinKind[] = ["id_proof", "pan", "address_proof", "education", "bank_details"];
export const PREJOIN_LABEL: Record<PrejoinKind, string> = {
  id_proof: "ID proof",
  pan: "PAN card",
  address_proof: "Address proof",
  education: "Education certificates",
  bank_details: "Bank details (for salary)",
};
export const PREJOIN_STATUS_LABEL: Record<PrejoinStatus, string> = { not_submitted: "Not submitted", submitted: "Submitted", checked: "HR checked original" };
export const PREJOIN_NOTE = "Documents are checked in person; Pravah stores status only.";

export const prejoinId = (employeeId: string, kind: PrejoinKind) => `${employeeId}__${kind}`;

export function prejoinStatus(rows: PrejoinDoc[], employeeId: string, kind: PrejoinKind): PrejoinStatus {
  return rows.find((r) => r.id === prejoinId(employeeId, kind))?.status ?? "not_submitted";
}

export function prejoinChecklist(rows: PrejoinDoc[], employeeId: string) {
  const items = PREJOIN_KINDS.map((kind) => ({ kind, label: PREJOIN_LABEL[kind], status: prejoinStatus(rows, employeeId, kind), row: rows.find((r) => r.id === prejoinId(employeeId, kind)) ?? null }));
  return { items, checked: items.filter((i) => i.status === "checked").length, submitted: items.filter((i) => i.status === "submitted").length };
}

/**
 * Allowed moves. The joiner: not submitted ↔ submitted (until HR has checked it). HR: submitted → checked (they saw
 * the original), checked → submitted (undo), and may also mark it submitted on the joiner's behalf.
 */
export function prejoinMove(role: "joiner" | "hr", from: PrejoinStatus, to: PrejoinStatus): boolean {
  if (from === to) return false;
  if (role === "joiner") return (from === "not_submitted" && to === "submitted") || (from === "submitted" && to === "not_submitted");
  return (from === "submitted" && to === "checked") || (from === "checked" && to === "submitted") || (from === "not_submitted" && to === "submitted") || (from === "submitted" && to === "not_submitted");
}
