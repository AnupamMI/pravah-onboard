// Landing page › "What makes Pravah different": the standout section, as a compact bento. Desktop (≥1024px): the
// "Pravah learns" card on the left (60%, full height) with three live numbers as pills
// (src/lib/server/landingStats.ts), and the two ideas that keep it honest stacked on the right (40%). Tablet: the
// learning card full width, the two side by side under it. Phones: all stacked, learning first. Under it, the loop
// every result runs through, with a dot travelling round it (CSS only; still with reduced motion).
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

      <div className="diff-bento mt-4" data-diff-bento>
        <article className="diff-hero" aria-labelledby="learns-title" data-diff-hero>
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h3 id="learns-title" className="text-[28px] leading-[34px] font-bold">
                {LEARNS.title}
              </h3>
              <p className="mt-2 max-w-[56ch] text-[16px] leading-[1.5]">{LEARNS.body}</p>
            </div>
            <Image src="/landing/agents-learn.webp" alt="" width={400} height={400} sizes="(min-width: 1024px) 96px, 72px" className="tile-art diff-art-img" aria-hidden data-diff-art />
          </div>

          <ul className="mt-4 flex flex-wrap gap-2" aria-label="From the learning data" data-learn-stats>
            {learnStats(stats).map((s) => (
              <li key={s.key} className="diff-pill" title={s.title} data-stat={s.key}>
                <span className="text-[18px] leading-[22px] font-bold">{s.value}</span>
                <span className="text-[14px] leading-[20px] text-fg-2">{s.caption}</span>
              </li>
            ))}
          </ul>

          <div className="mt-3 flex flex-wrap items-center gap-2" data-learn-powers>
            <p className="label mr-1 shrink-0">{LEARNS.powersLabel}</p>
            <ul className="flex min-w-0 flex-wrap gap-2">
              {LEARNS.powers.map((p) => (
                <li key={p.key}>
                  <Link href={p.href} className="diff-chip" data-power={p.key}>
                    {p.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-4">
            <p className="text-[12px] leading-[18px] text-fg-2" data-learn-note>{LEARNS.note}</p>
            <Link href={LEARNS.link.href} className="inline-flex min-h-8 items-center gap-1 text-[14px] font-semibold underline underline-offset-4" data-learn-link>
              {LEARNS.link.label.replace(/\s*→$/, "")} <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </article>

        {DIFF_CARDS.map((c) => {
          const Icon = CARD_ICON[c.key];
          return (
            <article key={c.key} className="diff-card" aria-labelledby={`diff-${c.key}-title`} data-diff-card={c.key}>
              <span className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-edge bg-accent-soft text-fg" style={{ boxShadow: "2px 2px 0 var(--shadow-ink)" }} aria-hidden>
                  <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
                </span>
                <h3 id={`diff-${c.key}-title`} className="text-[18px] leading-[24px] font-bold">{c.title}</h3>
              </span>
              <p className="mt-2 text-[14px] leading-[1.45] text-fg-2">{c.body}</p>
              <Link href={c.link.href} className="mt-auto inline-flex min-h-8 items-center gap-1 self-start pt-2 font-semibold text-accent-text underline-offset-4 hover:underline">
                {c.link.label.replace(/\s*→$/, "")} <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </article>
          );
        })}
      </div>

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
