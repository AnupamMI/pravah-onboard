import type { Employee, Snapshot } from "@/lib/types";
import type { JoinerSummary } from "@/lib/views";

/** What every HR tab gets: the snapshot, the HR person, and the active joiners (leavers already left out). */
export type HrTabProps = { snap: Snapshot; me: Employee; all: JoinerSummary[] };
