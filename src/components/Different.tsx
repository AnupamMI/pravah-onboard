// Landing page › "What makes Pravah different": the standout section. Learning first — a full-width card with three
// live numbers (src/lib/server/landingStats.ts) and where learning shows up; then the two ideas that keep it honest;
// then the loop every result runs through, with a dot travelling round it (CSS only; still with reduced motion).
// The words live in src/lib/landingCopy.ts.
import { ArrowRight, Calculator, ClipboardCheck, RefreshCw, Sparkles, UserCheck, Wrench, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { DIFF_CARDS, DIFF_TITLE, FLOW, FLOW_LABEL, learnStats, LEARNS } from "@/lib/landingCopy";

const CARD_ICON: Record<(typeof DIFF_CARDS)[number]["key"], LucideIcon> = { proof: ClipboardCheck, fix: Wrench };
const FLOW_ICON: Record<(typeof FLOW)[number]["key"], LucideIcon> = { rules: Calculator, ai: Sparkles, person: UserCheck, learn: RefreshCw };

export function Different({ stats }: { stats: Parameters<typeof learnStats>[0] }) {
  return (
    <section aria-labelledby="different-title" data-different>
      <h2 id="different-title" className="text-[26px] leading-[32px] font-bold">
        {DIFF_TITLE}
      </h2>

      {/* The hero card: full width, first on phones too. */}
      <article className="diff-hero mt-4" aria-labelledby="learns-title" data-diff-hero>
        <div className="min-w-0">
          <h3 id="learns-title" className="text-[30px] leading-[36px] font-bold sm:text-[34px] sm:leading-[40px]">
            {LEARNS.title}
          </h3>
          <p className="mt-3 max-w-[60ch] text-[18px] leading-[1.5]">{LEARNS.body}</p>

          <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="From the learning data" data-learn-stats>
            {learnStats(stats).map((s) => (
              <li key={s.key} className="diff-stat" data-stat={s.key}>
                <span className="block text-[28px] leading-[32px] font-bold">{s.value}</span>
                <span className="mt-1 block text-[14px] leading-[20px] text-fg-2">{s.caption}</span>
              </li>
            ))}
          </ul>

          <div className="mt-5 flex flex-wrap items-center gap-2" data-learn-powers>
            <p className="label mr-1">{LEARNS.powersLabel}</p>
            <ul className="flex flex-wrap gap-2">
              {LEARNS.powers.map((p) => (
                <li key={p.key}>
                  <Link href={p.href} className="diff-chip" data-power={p.key}>
                    {p.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <p className="mt-4 text-[14px] leading-[20px] text-fg-2" data-learn-note>{LEARNS.note}</p>
          <Link href={LEARNS.link.href} className="btn mt-4 min-h-11 px-4" data-learn-link>
            {LEARNS.link.label.replace(/\s*→$/, "")} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        <div className="diff-art" aria-hidden>
          <Image src="/landing/agents-learn.webp" alt="" width={400} height={400} sizes="(min-width: 1024px) 176px, 140px" className="tile-art diff-art-img" />
          <Image src="/landing/past-cohort.webp" alt="" width={400} height={400} sizes="(min-width: 1024px) 176px, 140px" className="tile-art diff-art-img" />
        </div>
      </article>

      <ul className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        {DIFF_CARDS.map((c) => {
          const Icon = CARD_ICON[c.key];
          return (
            <li key={c.key} className="card flex flex-col" data-diff-card={c.key}>
              <span className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                  <Icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <h3 className="text-[20px] leading-[26px] font-bold">{c.title}</h3>
              </span>
              <p className="mt-3 flex-1 text-[16px] leading-[1.55] text-fg-2">{c.body}</p>
              <Link href={c.link.href} className="mt-4 inline-flex items-center gap-1 self-start font-semibold text-accent-text underline-offset-4 hover:underline">
                {c.link.label.replace(/\s*→$/, "")} <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>

      {/* The loop. Arrows between the steps, and a return line from the last step back to the first; a dot travels
          each arrow in turn (CSS animation, compositor-only). With reduced motion there is no dot. */}
      <div className="card mt-4" data-flow>
        <h3 className="label">{FLOW_LABEL}</h3>
        <div className="flow-wrap mt-4">
        <ol className="flow" aria-label={`${FLOW.map((f) => f.title).join(", then ")}, and back to the start`}>
          {FLOW.map((f, i) => {
            const Icon = FLOW_ICON[f.key];
            return (
              <li key={f.key} className="flow-item">
                <span className="flow-step" data-flow-step={f.key}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-edge bg-raised" aria-hidden>
                    <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
                  </span>
                  <span className="text-[16px] leading-[21px] font-bold">{f.title}</span>
                </span>
                {i < FLOW.length - 1 && (
                  <span className="flow-arrow" aria-hidden>
                    <span className={`flow-dot-track flow-seg-${i}`}>
                      <span className="flow-dot" />
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <span className="flow-return" aria-hidden>
          <span className="flow-dot-track flow-seg-back">
            <span className="flow-dot" />
          </span>
        </span>
        </div>
      </div>
    </section>
  );
}
