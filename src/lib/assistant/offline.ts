// Deterministic assistant: used when no LLM is configured or the LLM call fails ("AI offline").
// It routes the question to the same role-scoped tools and formats their rule-based results, so every
// required question still gets a correct answer — just in plainer words.
import { FAQ_DOC_ID, FAQ_TITLE, type PartResult } from "../docs/grounding";
import type { Role } from "../types";
import { personScopeRefusal, runTool, ToolDenied, type ToolCtx, type ToolName } from "./tools";

export interface ToolCall {
  name: string;
  args: unknown;
  ok: boolean;
  denied?: boolean;
  error?: string;
}

export interface Citation {
  docId: string;
  title: string;
}

export interface AssistantReply {
  answer: string;
  /** ai = a model answered · offline = the rules answered because AI is unavailable · rules = a fixed rule answered
   *  on purpose (e.g. a question about someone outside the asker's scope), whatever the AI's state. */
  mode: "ai" | "offline" | "rules";
  /** Why the LLM wasn't used (offline only). */
  reason?: string;
  provider?: string;
  tools: ToolCall[];
  citations: Citation[];
  /** Served from the answer cache: no LLM call was made. */
  cached?: boolean;
}

/** Runs a tool and records the call (incl. refusals) for the transparency line under each answer. */
export function callTool(name: string, args: unknown, ctx: ToolCtx, log: ToolCall[]): { ok: true; result: unknown } | { ok: false; error: string; denied: boolean } {
  try {
    const result = runTool(name, args, ctx);
    log.push({ name, args, ok: true });
    return { ok: true, result };
  } catch (e) {
    const denied = e instanceof ToolDenied;
    log.push({ name, args, ok: false, denied, error: (e as Error).message });
    return { ok: false, error: (e as Error).message, denied };
  }
}

/** Titles of documents whose passages a search_docs result returned. */
export function citationsFrom(result: unknown, ctx: ToolCtx): Citation[] {
  const r = result as { grounded?: boolean; passages?: { document: string }[] };
  if (!r?.grounded || !r.passages) return [];
  const titles = [...new Set(r.passages.map((p) => p.document))];
  return titles.map((title) => ({ title, docId: title === FAQ_TITLE ? FAQ_DOC_ID : (ctx.snap.documents.find((d) => d.title === title)?.id ?? "") }));
}

type Intent = { tool: ToolName; args: Record<string, unknown> } | null;

/** Keyword intent → tool. Order matters: the specific team questions first, documents last. */
export function routeIntent(question: string, role: Role, ctx: ToolCtx): Intent {
  const q = question.toLowerCase();
  if (/bottleneck|stuck|slow(ing)? down|where .*(delay|behind|blocked)|what.*(blocking|holding)/.test(q)) return { tool: "get_bottlenecks", args: {} };
  if (/need(s)? (my |your )?attention|at risk|struggling|who.*(behind|attention|help)|which joiner/.test(q)) return { tool: "get_team_status", args: {} };
  const named = ctx.snap.employees.find((e) => e.role === "joiner" && new RegExp(`\\b${e.name.split(" ")[0].toLowerCase()}\\b`).test(q));
  if (/health|score|why is|how is|doing/.test(q) && named && role !== "joiner") return { tool: "get_health", args: { employee: named.name } };
  const meetingQ = /\b(meetings?|1:1s?|one[- ]on[- ]one|check-?in|calendar|double[- ]booked|reschedul\w*|postpon\w*|buddy lunch|coffee|orientation session|team intro\w*)\b/.test(q);
  if (meetingQ) {
    const kind = /\b(30)[- ]?day|day[- ]?30\b/.test(q) ? "check_in_30" : /\b60[- ]?day|day[- ]?60\b/.test(q) ? "check_in_60" : /\b90[- ]?day|day[- ]?90\b/.test(q) ? "check_in_90" : /\b1:1|one[- ]on[- ]one/.test(q) ? "manager_1on1" : /buddy lunch/.test(q) ? "buddy_lunch" : /coffee/.test(q) ? "buddy_coffee" : /team intro/.test(q) ? "team_intro" : /orientation|hr session/.test(q) ? "hr_session" : undefined;
    const focus = /double[- ]booked|conflict|clash/.test(q) ? "conflicts" : /\bmissed\b|didn'?t happen/.test(q) ? "missed" : /\bnext\b|upcoming|this week|coming up/.test(q) || !kind ? "upcoming" : "all";
    // A named joiner other than the asker is passed on, so the tool can refuse instead of answering about someone else.
    return { tool: "get_meetings", args: { focus, ...(kind ? { kind } : {}), ...(named && named.id !== ctx.me.id ? { employee: named.name } : {}) } };
  }
  if (/\b(overdue|late|missed|past due)\b/.test(q)) return { tool: "get_overdue", args: { scope: role === "hr" ? "org" : role === "manager" ? "team" : "mine" } };
  if (/(this|next) week|should i (do|complete|finish)|to ?do|my tasks|what('s| is) (due|next)|what (do|should) i (still )?(need to )?complete/.test(q)) return { tool: "get_my_tasks", args: { week: true } };
  if (role === "joiner" && /progress|journey|how am i|phase|milestone|survey|day \d+|on track/.test(q)) return { tool: "get_my_journey", args: {} };
  if (/team|my joiners|everyone|status|progress/.test(q) && role !== "joiner") return { tool: "get_team_status", args: {} };
  return { tool: "search_docs", args: { query: question } };
}

export function answerOffline(question: string, ctx: ToolCtx, reason: string, provider?: string): AssistantReply {
  const tools: ToolCall[] = [];
  const intent = routeIntent(question, ctx.me.role, ctx);
  const base = { mode: "offline" as const, reason, provider, tools };
  // Another joiner's personal data outside the asker's scope: the fixed, role-worded refusal (no document search).
  const refusal = personScopeRefusal(question, ctx);
  if (refusal) return { answer: refusal, mode: "rules", provider, tools, citations: [] };
  if (!intent) return { ...base, answer: "I can help with your tasks, your journey, your team and company policies. Try one of the suggested questions.", citations: [] };

  const res = callTool(intent.tool, intent.args, ctx, tools);
  if (!res.ok) {
    const answer = res.denied
      ? `That's outside what your role can see, so I can't answer it here (${res.error}). Ask ${ctx.me.role === "joiner" ? "your manager or People Partner" : "HR"}.`
      : `I couldn't look that up: ${res.error}.`;
    return { ...base, answer, citations: [] };
  }
  return { ...base, answer: FORMAT[intent.tool](res.result as never, ctx), citations: intent.tool === "search_docs" ? citationsFrom(res.result, ctx) : [] };
}

// ------------------------------------------------------------------ formatting (plain, rule-based wording)
type R = Record<string, never> & Record<string, unknown>;
const list = (items: string[], empty: string) => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);
interface TV {
  title: string;
  status: string;
  due: string;
  owner: string;
  joiner?: string;
  mandatory?: boolean;
}
const tv = (t: TV, withJoiner = false) => `${withJoiner && t.joiner ? `**${t.joiner.split(" ")[0]}** · ` : ""}**${t.title}** — ${t.status}, due ${t.due}${t.mandatory ? " · mandatory" : ""}`;

const FORMAT: Record<ToolName, (r: R, ctx: ToolCtx) => string> = {
  get_my_tasks(r) {
    if ("to_complete" in r) {
      const todo = r.to_complete as unknown as TV[];
      const waiting = r.waiting_on_others as unknown as TV[];
      const head = todo.length
        ? `This week, complete these ${todo.length} task${todo.length > 1 ? "s" : ""} — most urgent first${(r.overdue_count as number) ? ` (${r.overdue_count} already late)` : ""}:`
        : "Nothing of yours is due this week. 🎉";
      return [head, list(todo.map((t) => tv(t)), ""), waiting.length ? `\nWaiting on others: ${waiting.map((t) => `${t.title} (${t.owner})`).join("; ")}.` : ""].filter(Boolean).join("\n");
    }
    const tasks = r.tasks as unknown as TV[];
    return tasks.length ? `Your open tasks this week:\n${list(tasks.map((t) => tv(t, true)), "")}` : "You have no open tasks due this week.";
  },
  get_meetings(r) {
    if (r.out_of_scope) return String(r.say);
    type MV = { joiner: string; title: string; when: string; where: string; with: string[]; status: string; pending_move?: string; was?: string };
    const one = (m: MV, withJoiner: boolean) => `${withJoiner ? `**${m.joiner.split(" ")[0]}** · ` : ""}**${m.title}** — ${m.when} · ${m.status}${m.pending_move ? ` · ${m.pending_move.startsWith("time change") ? m.pending_move : `move to ${m.pending_move}`}` : ""}${m.was ? ` (was ${m.was})` : ""} · ${m.where} · with ${m.with.join(", ")}`;
    const conflicts = r.conflicts as unknown as { person: string; when: string; meetings: string[] }[];
    const meetings = r.meetings as unknown as MV[];
    const missed = r.missed as unknown as MV[];
    const many = new Set([...meetings, ...missed].map((m) => m.joiner)).size > 1;
    if (r.focus === "conflicts") return conflicts.length ? `**${conflicts.length} double-booking${conflicts.length > 1 ? "s" : ""}:**\n${list(conflicts.map((c) => `**${c.person}** is double-booked on ${c.when}: “${c.meetings[0]}” and “${c.meetings[1]}”`), "")}` : "Nobody is double-booked.";
    if (r.focus === "missed") return missed.length ? `**${missed.length} missed meeting${missed.length > 1 ? "s" : ""}** (the day passed and nobody marked it done — the Follow-up agent proposes a new time for approval):\n${list(missed.map((m) => one(m, true)), "")}` : "No missed meetings.";
    const head = r.focus === "upcoming" ? (meetings.length ? `Coming up (from ${r.today}):` : "No upcoming meetings.") : meetings.length ? "" : "No meetings like that in the calendar.";
    const extra = r.focus === "upcoming" && missed.length ? `\n\nAlso missed: ${missed.map((m) => `${m.title} (${m.when})`).join("; ")}.` : "";
    return `${head ? `${head}\n` : ""}${list(meetings.map((m) => one(m, many)), "")}${extra}`.trim();
  },
  get_my_journey(r) {
    const m = r.next_milestone as { title: string; due: string } | null;
    return [
      `You're on **Day ${r.journey_day}** (${r.phase}). Progress **${r.progress_pct}%** vs **${r.expected_by_today_pct}%** expected by today.`,
      `${r.overdue_count} task${r.overdue_count === 1 ? "" : "s"} overdue.${m ? ` Next milestone: ${m.title} (${m.due}).` : ""}`,
      `Your manager is ${r.manager ?? "not assigned"}, your buddy ${r.buddy ?? "not assigned"}.`,
    ].join("\n");
  },
  get_team_status(r) {
    const att = r.needs_attention as unknown as { name: string; health: number; why: string; actions: string[] }[];
    if (!att.length) return "Nobody needs attention right now — every joiner is on track with no big warning signal.";
    return [
      `**${att.length} ${att.length === 1 ? "person needs" : "people need"} attention** (worst first):`,
      ...att.map((a) => `- **${a.name}** (health ${a.health}) — ${a.why}.\n  ${a.actions.map((x) => `→ ${x}`).join("\n  ")}`),
      `\n_${r.note}_`,
    ].join("\n");
  },
  get_overdue(r) {
    const t = r.tasks as unknown as TV[];
    if (!r.count) return "Nothing is overdue.";
    return `**${r.count} overdue** (${r.mandatory_count} mandatory/compliance), most urgent first:\n${list(t.map((x) => tv(x, r.scope !== "mine")), "")}${r.truncated ? "\n…and more." : ""}`;
  },
  get_health(r) {
    const sig = r.signals as unknown as { signal: string; points: number; detail: string }[];
    return [
      `**${r.name}: ${r.score}/100 (${r.band})**`,
      list(sig.map((s) => `${s.signal}: ${s.points > 0 ? "+" : ""}${s.points} — ${s.detail}`), "No warning signals."),
      `_${r.note}_`,
    ].join("\n");
  },
  get_bottlenecks(r) {
    const dept = (r.overdue_by_department as unknown as Record<string, number>[]).map((o) => Object.entries(o)[0]);
    const owner = (r.overdue_by_owner as unknown as Record<string, number>[]).map((o) => Object.entries(o)[0]);
    const acts = r.most_late_activities as unknown as { activity: string; joiners_late: number; who: string }[];
    const low = r.low_survey_ratings as unknown as { joiner: string; rating: number; quote: string }[];
    return [
      `**${r.overdue_total} tasks are overdue.** The main bottlenecks:`,
      dept[0] ? `- **By department:** ${dept.map(([k, n]) => `${k} ${n}`).join(", ")} — ${dept[0][0]} carries ${Math.round(((dept[0][1] as number) / (r.overdue_total as number)) * 100)}%.` : "",
      owner[0] ? `- **By owner:** ${owner.map(([k, n]) => `${k} ${n}`).join(", ")}.` : "",
      acts[0] ? `- **Activities most often late:** ${acts.slice(0, 3).map((a) => `${a.activity} (${a.who})`).join("; ")}.` : "",
      (r.compliance_overdue as unknown as string[]).length ? `- **Compliance overdue:** ${(r.compliance_overdue as unknown as string[]).slice(0, 4).join("; ")}.` : "",
      low.length ? `- **Survey signal:** ${low.map((l) => `${l.joiner} rated ${l.rating}/5 — “${l.quote}”`).join(" ")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  },
  search_docs(r) {
    const passages = r.passages as unknown as { document: string; text: string }[];
    if (!r.grounded) return r.if_not_grounded_say as string;
    const byDoc = new Map<string, string[]>();
    for (const p of passages) byDoc.set(p.document, [...(byDoc.get(p.document) ?? []), p.text]);
    const found = [...byDoc].map(([doc, lines]) => `From **${doc}**:\n${list(lines, "")}`);
    // Several parts: "I don't know — ask {owner}" for each part nothing covers.
    const missing = ((r.parts as unknown as PartResult[] | undefined) ?? []).filter((p) => !p.grounded).map((p) => `- **${p.question.charAt(0).toUpperCase() + p.question.slice(1)}?** ${p.if_not_grounded_say}`);
    return [...found, ...(missing.length ? [`Not covered by the documents or the FAQ:\n${missing.join("\n")}`] : [])].join("\n\n");
  },
};
