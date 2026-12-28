// Arrival & relocation demo data (fictional). Pre-joining answers for the brief joiners and SIMULATED daily check-in
// times (in real life: the HRMS, e.g. Keka — no GPS, no location tracking). Nothing here touches tasks, so the
// brief's progress numbers are unchanged.
//
//   Kabir (Day 12, Customer Success) — moved from Lucknow; late on 3 of his last 5 workdays → arrival help suggested.
//   Priya (Day 17, Technology)       — moved from Kochi; on time → nothing (relocated alone isn't enough).
//   Aarav (Day 28, Technology)       — lives in Delhi, 75-minute commute; late on 2 of 5 → nothing (needs 3).
//   Rohan, Sneha                     — past week 4: the rule doesn't look at them.
import { addDays } from "@/lib/dates";
import { isWorkday, type ArrivalCheckin, type RelocationAnswer } from "@/lib/arrival";

const at = (d: string) => `${d}T09:00:00.000Z`;

export function seedRelocations(joining: Record<string, string>): RelocationAnswer[] {
  const pre = (id: string) => at(addDays(joining[id], -10));
  return [
    { id: "emp_kabir", employee_id: "emp_kabir", current_city: "Lucknow", relocating: true, commute_minutes: 35, answered_at: pre("emp_kabir") },
    { id: "emp_priya", employee_id: "emp_priya", current_city: "Kochi", relocating: true, commute_minutes: 20, answered_at: pre("emp_priya") },
    { id: "emp_aarav", employee_id: "emp_aarav", current_city: "Delhi", relocating: false, commute_minutes: 75, answered_at: pre("emp_aarav") },
    { id: "emp_rohan", employee_id: "emp_rohan", current_city: "Gurugram", relocating: false, commute_minutes: 25, answered_at: pre("emp_rohan") },
    { id: "emp_sneha", employee_id: "emp_sneha", current_city: "Pune", relocating: true, commute_minutes: 30, answered_at: pre("emp_sneha") },
  ];
}

/** A stable time between 09:05 and 09:40 (on time), or 09:50–10:25 (late), from the person and the day. */
function time(id: string, day: string, late: boolean): string {
  const h = [...`${id}${day}`].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
  const min = late ? 50 + (h % 36) : 5 + (h % 36);
  return `${String(9 + Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** Workdays from joining to today (or Day 28), with the given workdays (counted back from the latest) late. */
export function simulatedCheckins(id: string, joined: string, today: string, lateFromEnd: number[] = []): ArrivalCheckin[] {
  const days: string[] = [];
  for (let d = joined; d <= today && d <= addDays(joined, 28); d = addDays(d, 1)) if (isWorkday(d)) days.push(d);
  return days.map((day, i) => {
    const back = days.length - 1 - i; // 0 = latest workday
    return { id: `${id}@${day}`, employee_id: id, day, check_in: time(id, day, lateFromEnd.includes(back)), source: "simulated_hrms" as const };
  });
}

export function seedCheckins(joining: Record<string, string>, today: string): ArrivalCheckin[] {
  return [
    ...simulatedCheckins("emp_kabir", joining.emp_kabir, today, [0, 1, 3]),
    ...simulatedCheckins("emp_priya", joining.emp_priya, today, [6]),
    ...simulatedCheckins("emp_aarav", joining.emp_aarav, today, [1, 4, 9]),
  ];
}
