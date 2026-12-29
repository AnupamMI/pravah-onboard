// Plain words for why the AI was offline, for joiners, managers and HR dashboards. The raw reason (which can name a
// server setting) stays in the AI Control Room's audit log and the README.
export function plainOfflineReason(reason: string | null | undefined): string {
  const r = reason ?? "";
  if (/daily limit|budget|quota|429|rate/i.test(r)) return "daily AI limit reached";
  if (/not set|no key|key/i.test(r)) return "no AI key on this server";
  if (/timed? ?out|timeout/i.test(r)) return "the AI didn't answer in time";
  return "the AI call didn't work";
}
