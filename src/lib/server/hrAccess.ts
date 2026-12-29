// Is this demo identity an HR person? HR people come only from the seed (no route creates or changes one), so the
// known ones are answered without a database round trip; any other id still asks the store, as before.
import type { Employee } from "@/lib/types";
import type { Store } from "./store";

/** HR people in src/data/seed.ts (a test keeps this in step). */
export const SEED_HR_IDS: ReadonlySet<string> = new Set(["emp_meera"]);

export async function isHrPerson(id: string, store: () => Store): Promise<boolean> {
  if (SEED_HR_IDS.has(id)) return true;
  return (await store().get<Employee>("employees", id).catch(() => null))?.role === "hr";
}
