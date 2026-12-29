// Joiner Circle (server). Who may see what is decided here — the tables are server-only and never in the snapshot.
// Joiners (active, not left) see the board, their cohort's threads and — only when BOTH opted in — commute-buddy
// suggestions. HR sees everything for moderation. Managers and buddies see nothing (it's the joiners' space).
// Every write is ONE atomic call with its event; events carry no post text, area or hometown.
import "server-only";
import { SAFETY_ROUTE } from "@/lib/anon";
import {
  ADDRESS_TEXT,
  buddySuggestions,
  CIRCLE,
  cohortOf,
  emptyProfile,
  flatExpiry,
  isLive,
  looksLikeAddress,
  profileProblem,
  REPORT_LINE,
  screenPost,
  type CircleIntro,
  type CirclePost,
  type CircleProfile,
  type CommuteMode,
  type PostKind,
} from "@/lib/circle";
import { exitState, exitsAsOf } from "@/lib/exits";
import type { Employee, ExitRecord } from "@/lib/types";
import { ActionError, atomically, eventRow, getToday } from "./actions";
import { getStore, type Store } from "./store";

type Role = "joiner" | "hr";

async function ctx(actorId: string, store: Store) {
  const [employees, exits, today] = await Promise.all([store.all<Employee>("employees"), store.all<ExitRecord>("exits"), getToday(store)]);
  const actor = employees.find((e) => e.id === actorId);
  if (!actor) throw new ActionError("Unknown person", 404);
  const live = exitsAsOf(exits, today);
  const active = (e: Employee) => {
    const x = live.find((r) => r.employee_id === e.id);
    return e.role === "joiner" && !!e.joining_date && (!x || (x.kind === "leaving" && exitState(x, today) !== "left"));
  };
  const joiners = employees.filter(active);
  const role: Role | null = actor.role === "hr" ? "hr" : active(actor) ? "joiner" : null;
  return { actor, employees, joiners, today, role };
}
const needJoiner = (role: Role | null) => {
  if (role !== "joiner") throw new ActionError("The Circle is for joiners", 403);
};
const needMember = (role: Role | null) => {
  if (!role) throw new ActionError("The Circle is for joiners (and HR, for moderation)", 403);
};

const profilesOf = (store: Store) => store.all<CircleProfile>("circle_profiles").then((rows) => rows.map(normProfile));
const normProfile = (p: CircleProfile): CircleProfile => ({ ...p, interests: p.interests ?? [], updated_on: String(p.updated_on).slice(0, 10) });
const postsOf = (store: Store) => store.all<CirclePost>("circle_posts").then((rows) => rows.map((p) => ({ ...p, created_on: String(p.created_on).slice(0, 10), expires_on: p.expires_on ? String(p.expires_on).slice(0, 10) : null, board_queue: p.board_queue ?? [] })));
const introsOf = (store: Store) => store.all<CircleIntro>("circle_intros").then((rows) => rows.map((i) => ({ ...i, created_on: String(i.created_on).slice(0, 10), decided_on: i.decided_on ? String(i.decided_on).slice(0, 10) : null })));

/** What a post looks like to the reader: no author id for others' hidden posts, never the board queue. */
function view(p: CirclePost, byId: Map<string, Employee>, meId: string, hr: boolean) {
  const author = byId.get(p.author_id);
  return {
    id: p.id,
    kind: p.kind,
    cohort: p.cohort,
    parent_id: p.parent_id,
    author: author ? { id: author.id, name: author.name, department: author.department } : null,
    mine: p.author_id === meId,
    title: p.title,
    body: p.body,
    created_on: p.created_on,
    expires_on: p.expires_on,
    status: p.status,
    ...(hr || p.author_id === meId ? { hidden_reason: p.hidden_reason, screen: p.screen } : {}),
    ...(hr ? { reports: p.reports, hidden_by: p.hidden_by } : {}),
  };
}
export type PostView = ReturnType<typeof view>;

export async function getCircle(input: { actorId: string; cohort?: string | null }, store: Store = getStore()) {
  const { actor, employees, joiners, today, role } = await ctx(input.actorId, store);
  needMember(role);
  const [profiles, intros, posts] = await Promise.all([profilesOf(store), introsOf(store), postsOf(store)]);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const hr = role === "hr";
  const myCohort = hr ? (input.cohort ?? null) : cohortOf(actor.joining_date);
  const cohorts = [...new Set(joiners.map((j) => cohortOf(j.joining_date)).filter((c): c is string => !!c))].sort().reverse();
  const cohort = hr ? (myCohort && cohorts.includes(myCohort) ? myCohort : (cohorts[0] ?? null)) : myCohort;
  const shown = (p: CirclePost) => p.created_on <= today && (isLive(p, today) || p.author_id === actor.id);
  const board = posts.filter((p) => p.kind === "flat" && shown(p)).sort((a, b) => b.created_on.localeCompare(a.created_on) || b.id.localeCompare(a.id));
  const threads = posts.filter((p) => p.kind === "thread" && p.cohort === cohort && shown(p)).sort((a, b) => b.created_on.localeCompare(a.created_on) || b.id.localeCompare(a.id));
  const replies = posts.filter((p) => p.kind === "reply" && shown(p) && threads.some((t) => t.id === p.parent_id)).sort((a, b) => a.created_on.localeCompare(b.created_on) || a.id.localeCompare(b.id));
  const me = profiles.find((p) => p.employee_id === actor.id) ?? emptyProfile(actor.id, today);
  const visibleIntros = intros.filter((i) => i.created_on <= today);
  return {
    role,
    today,
    profile: hr ? null : me,
    suggestions: hr ? [] : buddySuggestions(actor.id, profiles, joiners, visibleIntros),
    incoming: hr
      ? []
      : visibleIntros
          .filter((i) => i.to_id === actor.id && i.status === "pending" && profiles.find((p) => p.employee_id === i.from_id)?.opted_in && me.opted_in)
          .map((i) => ({ id: i.id, from: { id: i.from_id, name: byId.get(i.from_id)?.name ?? "A joiner", department: byId.get(i.from_id)?.department ?? "" }, reason: i.reason, created_on: i.created_on })),
    cohort,
    cohorts: hr ? cohorts : cohort ? [cohort] : [],
    board: board.map((p) => view(p, byId, actor.id, hr)),
    threads: threads.map((p) => view(p, byId, actor.id, hr)),
    replies: replies.map((p) => view(p, byId, actor.id, hr)),
    channel: { url: CIRCLE.CHANNEL_URL, label: "Placeholder link — in real life the company's Slack or Google Chat channel for this cohort" },
  };
}

export async function saveProfile(
  input: { actorId: string; opted_in: boolean; area_id: string | null; area_text: string | null; commute_mode: CommuteMode | null; hometown: string | null; interests: string[]; source?: string },
  store: Store = getStore(),
) {
  const { actor, today, role } = await ctx(input.actorId, store);
  needJoiner(role);
  const clean = (t: string | null) => (t && t.trim() ? t.trim().replace(/\s+/g, " ") : null);
  const row: CircleProfile = {
    employee_id: actor.id,
    opted_in: input.opted_in,
    area_id: input.area_id || null,
    area_text: clean(input.area_text),
    commute_mode: input.commute_mode,
    hometown: clean(input.hometown),
    interests: [...new Set(input.interests.map((i) => i.trim()).filter(Boolean))],
    updated_on: today,
  };
  const problem = profileProblem(row);
  if (problem) throw new ActionError(problem, 400);
  // The event says only what changed in kind (opted in or not) — never the area or hometown.
  const event = eventRow({ actor: actor.id, action: "circle.profile", entity: "employee", entity_id: actor.id, before: null, after: { opted_in: row.opted_in }, source: input.source }, today);
  await atomically(() => store.circleWrite({ op: "profile", row: row as unknown as Record<string, unknown>, expected: null, event }));
  return row;
}

const sameDay = (rows: { created_on: string }[], today: string) => rows.filter((r) => r.created_on === today).length;

export async function sayHi(input: { actorId: string; toId: string; source?: string }, store: Store = getStore()) {
  const { actor, joiners, today, role } = await ctx(input.actorId, store);
  needJoiner(role);
  const [profiles, intros] = await Promise.all([profilesOf(store), introsOf(store)]);
  const s = buddySuggestions(actor.id, profiles, joiners, intros).find((x) => x.employee.id === input.toId);
  if (!s) throw new ActionError("You can only say hi to a suggested commute buddy — both of you need to have opted in", 403);
  if (s.intro) throw new ActionError("You've already been introduced", 409, true);
  if (sameDay(intros.filter((i) => i.from_id === actor.id), today) >= CIRCLE.INTROS_PER_DAY) throw new ActionError(`That's ${CIRCLE.INTROS_PER_DAY} intros today — try again tomorrow`, 429);
  const row: CircleIntro = { id: `${actor.id}__${input.toId}`, from_id: actor.id, to_id: input.toId, reason: s.reason.slice(0, 80), status: "pending", created_on: today, decided_on: null };
  const event = eventRow({ actor: actor.id, action: "circle.intro", entity: "employee", entity_id: input.toId, before: null, after: { status: "pending" }, source: input.source }, today);
  await atomically(() => store.circleWrite({ op: "intro_new", row: row as unknown as Record<string, unknown>, expected: null, event }), "You've already been introduced");
  return { id: row.id, status: row.status };
}

export async function answerIntro(input: { actorId: string; id: string; accept: boolean; source?: string }, store: Store = getStore()) {
  const { actor, today, role } = await ctx(input.actorId, store);
  needJoiner(role);
  const intro = (await introsOf(store)).find((i) => i.id === input.id);
  if (!intro || intro.to_id !== actor.id) throw new ActionError("Intro not found", 404);
  const status = input.accept ? "accepted" : "ignored";
  // Ignoring is quiet: the sender keeps seeing "Said hi" — nobody is told they were ignored.
  const event = eventRow({ actor: actor.id, action: "circle.intro_answered", entity: "employee", entity_id: intro.from_id, before: { status: intro.status }, after: { status }, source: input.source }, today);
  await atomically(() => store.circleWrite({ op: "intro_decide", row: { id: intro.id, status, decided_on: today }, expected: "pending", event }), "This intro was already answered");
  return { id: intro.id, status };
}

export type PostResult = { route: "posted"; id: string } | { route: "held"; id: string; text: string } | { route: "safety"; id: string; safety: typeof SAFETY_ROUTE };

export async function createPost(input: { actorId: string; kind: PostKind; title?: string | null; body: string; parentId?: string | null; source?: string }, store: Store = getStore()): Promise<PostResult> {
  const { actor, today, role } = await ctx(input.actorId, store);
  needJoiner(role);
  const body = input.body.replace(/[ \t]+/g, " ").trim();
  const title = input.title?.replace(/\s+/g, " ").trim() || null;
  if (body.length < 3) throw new ActionError("Write a little more", 400);
  if (input.kind !== "reply" && (!title || title.length < 3)) throw new ActionError("Add a short title", 400);
  if (input.kind === "reply" && title) throw new ActionError("Replies have no title", 400);
  const text = `${title ?? ""}\n${body}`;
  // Privacy first: address-like text is refused before anything is stored.
  if (looksLikeAddress(text)) throw new ActionError(ADDRESS_TEXT, 400);
  const posts = await postsOf(store);
  let cohort: string | null = null;
  let parent: CirclePost | undefined;
  if (input.kind === "reply") {
    parent = posts.find((p) => p.id === input.parentId);
    if (!parent || parent.kind !== "thread" || !isLive(parent, today)) throw new ActionError("That thread isn't available", 404);
    cohort = parent.cohort;
  } else if (input.kind === "thread") cohort = cohortOf(actor.joining_date);
  if (input.kind !== "flat" && cohort !== cohortOf(actor.joining_date)) throw new ActionError("You can only post in your own cohort", 403);
  const screen = screenPost(text);
  // A safety post always goes through (to the Internal Committee route), whatever the count.
  if (screen.screen !== "safety" && sameDay(posts.filter((p) => p.author_id === actor.id), today) >= CIRCLE.POSTS_PER_DAY) throw new ActionError(`That's ${CIRCLE.POSTS_PER_DAY} posts today — try again tomorrow`, 429);
  const row: CirclePost = {
    id: crypto.randomUUID(),
    kind: input.kind,
    cohort,
    parent_id: parent?.id ?? null,
    author_id: actor.id,
    title,
    body,
    created_on: today,
    expires_on: input.kind === "flat" ? flatExpiry(today) : null,
    status: screen.status,
    screen: screen.screen,
    hidden_by: screen.status === "visible" ? null : "helpdesk",
    hidden_reason: screen.screen === "safety" ? "Routed to the Internal Committee" : screen.status === "held" ? `Held by the Helpdesk — ${screen.screen}` : null,
    reports: 0,
    board_queue: [screen.line],
  };
  const event = eventRow({ actor: actor.id, action: "circle.post", entity: "circle_post", entity_id: row.id, before: null, after: { kind: row.kind, status: row.status }, source: input.source }, today);
  await atomically(() => store.circleWrite({ op: "post", row: row as unknown as Record<string, unknown>, expected: null, event }));
  if (screen.screen === "safety") return { route: "safety", id: row.id, safety: SAFETY_ROUTE };
  if (screen.status === "held") return { route: "held", id: row.id, text: "Your post is held for HR to look at — it isn't shown for now." };
  return { route: "posted", id: row.id };
}

export async function reportPost(input: { actorId: string; postId: string; source?: string }, store: Store = getStore()) {
  const { actor, today, role } = await ctx(input.actorId, store);
  needJoiner(role);
  const [posts, reports] = await Promise.all([postsOf(store), store.all<{ post_id: string; reporter_id: string; created_on: string }>("circle_reports")]);
  const p = posts.find((x) => x.id === input.postId);
  if (!p || !isLive(p, today)) throw new ActionError("That post isn't shown any more", 404);
  if (p.author_id === actor.id) throw new ActionError("You can't report your own post — ask HR to take it down", 400);
  if (reports.filter((r) => r.reporter_id === actor.id && String(r.created_on).slice(0, 10) === today).length >= CIRCLE.REPORTS_PER_DAY) throw new ActionError("That's a lot of reports today — HR has them; try again tomorrow", 429);
  const event = eventRow({ actor: actor.id, action: "circle.report", entity: "circle_post", entity_id: p.id, before: { status: p.status }, after: { status: "hidden" }, source: input.source }, today);
  await atomically(
    () => store.circleWrite({ op: "report", row: { post_id: p.id, reporter_id: actor.id, created_on: today, hidden_reason: "Reported — hidden until HR reviews it", board_line: REPORT_LINE }, expected: null, event }),
    "You've already reported this post",
  );
  return { hidden: true };
}

/** HR moderation: hide any visible post, or restore a hidden / held one. Internal Committee posts stay with the IC. */
export async function moderatePost(input: { actorId: string; postId: string; action: "hide" | "restore"; source?: string }, store: Store = getStore()) {
  const { actor, today, role } = await ctx(input.actorId, store);
  if (role !== "hr") throw new ActionError("Only HR can hide or restore posts", 403);
  const p = (await postsOf(store)).find((x) => x.id === input.postId);
  if (!p) throw new ActionError("Post not found", 404);
  if (p.status === "ic_routed") throw new ActionError("This one is with the Internal Committee — it isn't moderated here", 409);
  const want = input.action === "hide" ? "hidden" : "visible";
  if (p.status === want) return { status: p.status };
  if (input.action === "hide" && p.status !== "visible") throw new ActionError("Already hidden", 409);
  const row = { id: p.id, status: want, hidden_by: input.action === "hide" ? actor.id : null, hidden_reason: input.action === "hide" ? "Hidden by HR" : null };
  const event = eventRow({ actor: actor.id, action: `circle.${input.action}`, entity: "circle_post", entity_id: p.id, before: { status: p.status }, after: { status: want }, source: input.source }, today);
  await atomically(() => store.circleWrite({ op: "moderate", row, expected: p.status, event }), "This post was just changed — refreshed");
  return { status: want };
}

/** HR: everything that needs a look — reported, held, routed to the IC, hidden — newest first. */
export async function circleModeration(input: { actorId: string }, store: Store = getStore()) {
  const { employees, today, role } = await ctx(input.actorId, store);
  if (role !== "hr") throw new ActionError("Only HR can see Circle moderation", 403);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const posts = (await postsOf(store)).filter((p) => p.created_on <= today);
  const flagged = posts.filter((p) => p.status !== "visible" || p.reports > 0).sort((a, b) => b.created_on.localeCompare(a.created_on) || b.id.localeCompare(a.id));
  return {
    flagged: flagged.map((p) => view(p, byId, input.actorId, true)),
    live: posts.filter((p) => isLive(p, today) && p.reports === 0).sort((a, b) => b.created_on.localeCompare(a.created_on) || b.id.localeCompare(a.id)).slice(0, 30).map((p) => view(p, byId, input.actorId, true)),
    counts: { posts: posts.length, live: posts.filter((p) => isLive(p, today)).length, flagged: flagged.length, ic: posts.filter((p) => p.status === "ic_routed").length },
  };
}

/** For the agent run: the Helpdesk's Circle screening lines since the last run (role only), then cleared. */
export async function takeCircleQueue(store: Store, day: string): Promise<string[]> {
  const rows = (await postsOf(store)).filter((p) => p.created_on <= day && p.board_queue.length > 0);
  await Promise.all(rows.map((p) => store.update("circle_posts", p.id, { board_queue: [] })));
  return rows.flatMap((p) => p.board_queue);
}
