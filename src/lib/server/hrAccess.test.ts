import { describe, expect, it } from "vitest";
import { EMPLOYEES } from "@/data/seed";
import { isHrPerson, SEED_HR_IDS } from "./hrAccess";
import type { Store } from "./store";

describe("HR access check", () => {
  it("the fast list is exactly the seed's HR people", () => {
    expect([...SEED_HR_IDS].sort()).toEqual(EMPLOYEES.filter((e) => e.role === "hr").map((e) => e.id).sort());
  });
  it("known HR needs no database; anyone else is looked up", async () => {
    let reads = 0;
    const store = () => ({ get: async (_t: string, id: string) => (reads++, EMPLOYEES.find((e) => e.id === id) ?? null) }) as unknown as Store;
    expect(await isHrPerson("emp_meera", store)).toBe(true);
    expect(reads).toBe(0);
    expect(await isHrPerson("emp_aarav", store)).toBe(false);
    expect(await isHrPerson("nobody", store)).toBe(false);
    expect(reads).toBe(2);
  });
});
