// Day-1 readiness: the calendar file (RFC 5545 .ics) and the fictional office details. Pure; the browser builds the
// file and downloads it — nothing is sent anywhere.
import { journeyDay } from "./dates";
import type { Employee, Task } from "./types";

/** Fictional office (AceVector is a fictional company). */
export const OFFICE = {
  name: "AceVector — Bengaluru office",
  address: "4th floor, Banyan Court, 12 Residency Road, Bengaluru 560025",
  reception: "Ground-floor reception, from 9:15 am",
  mapUrl: "https://www.openstreetmap.org/search?query=Residency%20Road%2C%20Bengaluru",
  bring: [
    "Government photo ID (Aadhaar, PAN or passport) — for your ID card",
    "Bank details and a cancelled cheque, if not uploaded yet",
    "Nothing for IT — your laptop and charger are issued at the IT desk",
    "Headphones for your first video calls",
    "Questions! Write them down as they come",
  ],
  schedule: [
    { time: "09:30", what: "Welcome at reception — your buddy meets you" },
    { time: "10:00", what: "IT desk: laptop, accounts, MFA set-up" },
    { time: "11:00", what: "Business orientation with HR" },
    { time: "13:00", what: "Lunch with your buddy" },
    { time: "14:30", what: "Workspace set-up and the Employee support directory" },
    { time: "16:00", what: "Hello with your manager: the first week" },
  ],
} as const;

export interface CalEvent {
  uid: string;
  title: string;
  date: string; // YYYY-MM-DD
  start: string; // HH:MM, India time (IST, UTC+5:30)
  end: string;
  location?: string;
  description?: string;
}

/** IST wall-clock time → UTC basic format, e.g. 2027-01-04 09:30 → 20270104T040000Z. */
export function istToUtc(date: string, time: string): string {
  const [h, m] = time.split(":").map(Number);
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h, m) - (5 * 60 + 30) * 60_000;
  return new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Text escaping (RFC 5545 §3.3.11). */
export function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Lines longer than 75 octets are folded: CRLF + one space (§3.1). */
export function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildIcs(events: CalEvent[], now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pravah Onboard//Day-1 readiness//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${istToUtc(e.date, e.start)}`,
      `DTEND:${istToUtc(e.date, e.end)}`,
      `SUMMARY:${escapeText(e.title)}`,
      ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

const taskOf = (tasks: Task[], key: string) => tasks.find((t) => t.id.endsWith(`__${key}`)) ?? null;

/** Day 1, the buddy lunch and the KRA meeting, from the joiner's own plan. */
export function day1Events(joiner: Employee, tasks: Task[], people: Employee[]): CalEvent[] {
  if (!joiner.joining_date) return [];
  const buddy = people.find((p) => p.id === joiner.buddy_id);
  const manager = people.find((p) => p.id === joiner.manager_id);
  const lunch = taskOf(tasks, "buddy_lunch");
  const kra = taskOf(tasks, "kra");
  const ev: CalEvent[] = [
    {
      uid: `day1-${joiner.id}@pravah-onboard.example`,
      title: "Day 1 at AceVector",
      date: joiner.joining_date,
      start: "09:30",
      end: "17:30",
      location: `${OFFICE.name}, ${OFFICE.address}`,
      description: `${buddy ? `${buddy.name} (your buddy) meets you at reception at 9:30. ` : ""}Bring a photo ID. Schedule: ${OFFICE.schedule.map((s) => `${s.time} ${s.what}`).join("; ")}.`,
    },
  ];
  if (lunch) ev.push({ uid: `buddy-lunch-${joiner.id}@pravah-onboard.example`, title: `Lunch with your buddy${buddy ? `, ${buddy.name}` : ""}`, date: lunch.start_date, start: "13:00", end: "14:00", location: OFFICE.name, description: "Your Day-1 buddy lunch — ask anything." });
  if (kra) ev.push({ uid: `kra-${joiner.id}@pravah-onboard.example`, title: `KRA conversation${manager ? ` with ${manager.name}` : ""}`, date: kra.due_date, start: "11:00", end: "12:00", location: OFFICE.name, description: "Agree your key result areas for the first months." });
  return ev;
}

/** Days until Day 1 (0 on the day itself), or null once they've started. */
export function daysToStart(joiner: Pick<Employee, "joining_date">, today: string): number | null {
  if (!joiner.joining_date) return null;
  const day = journeyDay(joiner.joining_date, today);
  return day < 0 ? -day : day === 0 ? 0 : null;
}

