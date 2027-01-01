// Plain language for the people who use Pravah: what joiners, managers and HR read stays free of technical words,
// section subtitles stay short, and buttons say what they do. Scans the user-facing components' visible text (JSX
// text, visible attributes, prose strings) with the TypeScript parser — comments, class names and code don't count.
// Allowed to be technical: the AI Control Room (guardrails, audit) and the README.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as L from "./landingCopy";

const ROOTS = ["src/components", "src/app"];
const SKIP = [/[\\/]controlRoom[\\/]/, /AiAudit\.tsx$/, /[\\/]app[\\/]hr[\\/]ai[\\/]/, /[\\/]app[\\/]api[\\/]/, /\.test\./, /chartOrder\.ts$/];
// Shared text modules that end up on screen.
const EXTRA = ["src/lib/landingCopy.ts", "src/lib/explain.ts", "src/lib/agents/plain.ts", "src/lib/offlineReason.ts", "src/lib/client/data.tsx"];

/** Banned in visible text (case-insensitive unless noted). */
export const JARGON: { re: RegExp; why: string }[] = [
  { re: /\bRLS\b/, why: "RLS" },
  { re: /\bHMAC\b/i, why: "HMAC" },
  { re: /\b409\b/, why: "409" },
  { re: /\bLLMs?\b/i, why: "LLM" },
  { re: /\btokens?\b/i, why: "tokens" },
  { re: /\bfallbacks?\b|fell back/i, why: "fallback" },
  { re: /\bJSON\b/i, why: "JSON" },
  { re: /\bsnapshots?\b/i, why: "snapshot" },
  { re: /\b[A-Z][A-Z0-9]{2,}_[A-Z0-9_]{2,}\b/, why: "env var name" },
  { re: /(^|[\s(])(src|lib|app)\/[\w/.-]+|\b[\w-]+\.(tsx?|sql|env)\b/, why: "file path" },
  { re: /\b(API|endpoint|payload|schema|regex|TF-IDF|BM25|cosine|HTTP|Supabase|Postgres|polling|webhook|cron|prompt version|p95|p50)\b/i, why: "developer term" },
];
const SUBTITLE_MAX_WORDS = 12;
const NON_VISIBLE_ATTRS = new Set(["className", "href", "key", "id", "style", "type", "name", "role", "src", "target", "rel", "value", "defaultValue", "htmlFor", "pattern", "inputMode", "autoComplete", "side", "align", "variant", "k", "info", "as", "tab", "data-id", "storageKey"]);
const VISIBLE_ATTRS = new Set(["title", "subtitle", "aria-label", "placeholder", "label", "alt", "text", "eyebrow", "sub", "hint", "empty"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

type Found = { file: string; line: number; text: string; kind: "text" | "subtitle" | "button" };

/** Visible text in one file. Prose = has a space and a letter, isn't a class list / URL / identifier. */
export function visibleText(file: string, src = readFileSync(file, "utf8")): Found[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Found[] = [];
  const add = (node: ts.Node, text: string, kind: Found["kind"] = "text") => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t) out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: t, kind });
  };
  const literal = (n: ts.Node | undefined): string | null => {
    if (!n) return null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.map((s) => `{x} ${s.literal.text}`)].join("");
    if (ts.isJsxExpression(n)) return literal(n.expression);
    if (ts.isParenthesizedExpression(n)) return literal(n.expression);
    return null;
  };
  const isProse = (s: string) => {
    const t = s.trim();
    if (!/[a-z]/i.test(t) || !/\s/.test(t)) return false;
    const words = t.split(/\s+/);
    // A class list ("flex items-center gap-2"): every word is css-like and at least one has - : [ or /.
    return !(words.every((w) => /^[a-z0-9:[\]/._%#()!&>*=-]+$/.test(w)) && words.some((w) => /[-:[/]/.test(w)));
  };
  const parentAttr = (n: ts.Node): string | null => {
    let p: ts.Node | undefined = n.parent;
    for (let i = 0; p && i < 4; i++, p = p.parent) if (ts.isJsxAttribute(p)) return p.name.getText(sf);
    return null;
  };
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    // Button labels: the text directly inside <button>, <Link> or <a>.
    if (ts.isJsxElement(n) && /^(button|Link|a)$/.test(n.openingElement.tagName.getText(sf))) {
      const label = n.children.filter(ts.isJsxText).map((c) => c.text).join(" ").replace(/\s+/g, " ").trim();
      if (label) add(n, label, "button");
    }
    if (ts.isJsxText(n)) {
      if (n.text.trim()) add(n, n.text);
    } else if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf);
      const v = literal(n.initializer);
      if (name === "subtitle" && v != null) add(n, v, "subtitle");
      else if (VISIBLE_ATTRS.has(name) && v != null) add(n, v);
      if (name === "className" || name === "key" || name === "href" || name === "id" || name === "style") return;
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
      const attr = parentAttr(n);
      const p = n.parent;
      const isKey = p && ts.isPropertyAssignment(p) && p.name === n;
      const inCall = p && ts.isCallExpression(p) && /^(fetch|post|get|import|require|useRememberedTab|store|localStorage\.\w+|querySelector\w*|getElementById|matchMedia|addEventListener|removeEventListener|dispatchEvent|setAttribute|getAttribute|startsWith|endsWith|includes|split|replace|test|match|new URLSearchParams)$/.test(p.expression.getText(sf));
      const s = literal(n) ?? "";
      const hiddenAttr = attr !== null && (NON_VISIBLE_ATTRS.has(attr) || VISIBLE_ATTRS.has(attr)); // visible ones are added above
      if (!hiddenAttr && !isKey && !inCall && !ts.isElementAccessExpression(p) && !(p && ts.isCaseClause(p)) && !(p && ts.isBinaryExpression(p) && /===|!==/.test(p.operatorToken.getText(sf))) && isProse(s) && !/^(bg|text|border|flex|grid|rounded|px|py|mt|mb|h|w|min|max|inline|hidden|sm:|md:|lg:|xl:)/.test(s.trim())) add(n, s);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// explain.ts entries shown only in the AI Control Room (technical words allowed there).
const CONTROL_ROOM_KEYS = ["ai_usage", "ai_audit", "ai_calls", "agent_trace"];
function controlRoomLines(file: string): Set<number> {
  const lines = readFileSync(file, "utf8").split("\n");
  const out = new Set<number>();
  lines.forEach((l, i) => {
    if (!CONTROL_ROOM_KEYS.some((k) => l.startsWith(`  ${k}: {`))) return;
    for (let j = i; j < lines.length; j++) {
      out.add(j + 1);
      if (/^ {2}\},?\s*$/.test(lines[j])) break;
    }
  });
  return out;
}
const skipLines = controlRoomLines("src/lib/explain.ts");

const ALL = [...ROOTS.flatMap(files), ...EXTRA].filter((f) => !SKIP.some((re) => re.test(f)));
// The landing page's eval figure is a credential for technical reviewers and must say plainly what it measured
// ("offline, no LLM"): the one landing line allowed to name the LLM. Nothing else on the landing page may.
const EVAL_LINE = /^Retrieval eval \(offline, no LLM\): \{x\}/;
const found = ALL.flatMap((f) => visibleText(f))
  .filter((x) => !(x.file.replace(/\\/g, "/").endsWith("lib/explain.ts") && skipLines.has(x.line)))
  .filter((x) => !(x.file.replace(/\\/g, "/").endsWith("lib/landingCopy.ts") && EVAL_LINE.test(x.text)));
const where = (x: Found) => `${x.file.replace(/\\/g, "/")}:${x.line}  “${x.text.slice(0, 110)}”`;

// PLAIN_DUMP=<file> writes every finding (handy while fixing).
if (process.env.PLAIN_DUMP) {
  const w = (x: Found) => `${x.file.replace(/\\/g, "/")}:${x.line}  “${x.text}”`;
  const jargon = found.flatMap((x) => JARGON.filter((j) => j.re.test(x.text)).map((j) => `${j.why}: ${w(x)}`));
  const subs = found.filter((x) => x.kind === "subtitle" && x.text.split(/\s+/).filter((t) => /[a-z0-9]/i.test(t)).length > SUBTITLE_MAX_WORDS).map(w);
  const btns = found.filter((x) => x.kind === "button").map(w);
  writeFileSync(process.env.PLAIN_DUMP, ["## JARGON", ...jargon, "## SUBTITLES", ...subs, "## BUTTONS", ...btns].join("\n"));
}

describe("plain language in what people see", () => {
  it("scans a real amount of text (sanity)", () => {
    expect(ALL.length).toBeGreaterThan(40);
    expect(found.length).toBeGreaterThan(800);
  });
  it("no technical words outside the AI Control Room and the README", () => {
    const bad = found.flatMap((x) => JARGON.filter((j) => j.re.test(x.text)).map((j) => `${j.why}: ${where(x)}`));
    expect(bad).toEqual([]);
  });
  it(`section subtitles are ${SUBTITLE_MAX_WORDS} words or fewer`, () => {
    const long = found.filter((x) => x.kind === "subtitle" && x.text.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length > SUBTITLE_MAX_WORDS).map(where);
    expect(long).toEqual([]);
  });
  it("buttons say the action — never “Submit” or “OK”", () => {
    const vague = found.filter((x) => x.kind === "button" && /^(submit|ok|okay|go|yes|no)$/i.test(x.text.trim())).map(where);
    expect(vague).toEqual([]);
  });
  it("the scanner catches what it should (and skips comments)", () => {
    const sample = `// LLM fallback in a comment\nexport function X() { return <Section title="A" subtitle="One two three four five six seven eight nine ten eleven twelve thirteen" icon={I}><p>Saved to the snapshot</p><button type="button" className="btn">OK</button></Section>; }`;
    const f = visibleText("x.tsx", sample);
    expect(f.some((x) => x.kind === "subtitle")).toBe(true);
    expect(f.some((x) => /snapshot/.test(x.text))).toBe(true);
    expect(f.some((x) => /LLM/.test(x.text))).toBe(false);
    expect(f.some((x) => x.kind === "button" && x.text === "OK")).toBe(true);
  });
});

// The landing page is read in seconds: a short headline, and every other line within 8 words. Descriptions are
// tighter still (6 words; 4 for each AI helper). Arrows and dashes don't count as words.
describe("landing page stays short", () => {
  it("each hero chip's accessible name starts with its exact visible text (voice control: “click Manager & HR review”)", () => {
    for (const h of Object.values(L.HOTSPOT_COPY)) expect(h.aria.startsWith(`${h.label} — `), h.label).toBe(true);
  });
  const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const over = (lines: string[], max: number) => lines.filter((t) => words(t) > max).map((t) => `${words(t)}: ${t}`);

  it("headline ≤ 8 words, every other line ≤ 8 words", () => {
    expect(words(`${L.HEADLINE.before} ${L.HEADLINE.highlight}`)).toBeLessThanOrEqual(8);
    const lines = [
      // SUBLINE is the one exception: the agreed wording is 9 words, and it is pinned word for word below.
      L.EYEBROW, L.TRY_TITLE, L.INSIDE_TITLE, L.TEAM_TITLE, L.TEAM_SUB, L.CREDIT, L.trustChecks(999), L.trustEval({ passed: 999, total: 999 }),
      L.ROLES_TITLE, L.START_TAG,
      ...L.ROLES.flatMap((r) => [r.label, r.who]),
      ...Object.values(L.HOTSPOT_COPY).flatMap((h) => [h.label, h.more]),
      ...L.SCENARIOS.map((x) => x.title), ...L.INSIDE.map((t) => t.title), L.MORE_LABEL, ...L.TRUST,
    ];
    expect(over(lines, 8)).toEqual([]);
  });

  it("descriptions ≤ 6 words, AI helpers ≤ 4 (“What makes Pravah different” has its own limit, below)", () => {
    // The HRMS tile is the one exception: the honest wording (receives; adapters) is pinned word for word.
    expect(over([...L.SCENARIOS, ...L.INSIDE.filter((t) => t.key !== "hrms")].map((x) => x.body), 6)).toEqual([]);
    expect(L.INSIDE.find((t) => t.key === "hrms")!.body).toBe("Receives new hires from any HRMS; adapters for Keka, Darwinbox, greytHR and BambooHR.");
    expect(over([L.COORDINATOR, ...Object.values(L.AGENT_COPY)].map((a) => a.body), 4)).toEqual([]);
  });

  it("uses the agreed headline and scenario lines", () => {
    expect(`${L.HEADLINE.before} ${L.HEADLINE.highlight}`).toBe("90-day onboarding, kept in sync");
    expect(L.HEADLINE.highlight).toBe("in sync");
    expect(L.SUBLINE).toBe("AI suggests. People decide. Everyone sees the same plan.");
    expect(L.SCENARIOS.map((x) => `${x.title} — ${x.body}`)).toEqual([
      "Missed POSH → escalation — HR approves the follow-up",
      "Bad Day-30 survey → buddy check-in — Manager approves a check-in",
      "New Product joiner → plan built — A 90-day plan in seconds",
      "HRMS new hire → plan and AI pack — One click; every step shown",
    ]);
  });
});

