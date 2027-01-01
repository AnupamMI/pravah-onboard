"use client";
// "Recommended for you" (joiner) and the compact reason line on the manager's joiner cards. The server computes the
// items from data already stored (src/lib/server/recommendations.ts); this only fetches and shows them.
import { BookOpen, GraduationCap, MessageCircle, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useData } from "@/lib/client/data";
import { plainOfflineReason } from "@/lib/offlineReason";
import type { Recommendation, RecommendationsResult, RecKind } from "@/lib/recommend";
import type { Employee, Snapshot } from "@/lib/types";
import { SectionLink } from "./SectionSidebar";
import { Tip, TipBody } from "./Tip";
import { Empty, Section, Skeleton } from "./ui";

/** One request per change of the shared data (any write moves `stamp`) or of the date. */
export function useRecommendations(snap: Snapshot, viewerId: string): RecommendationsResult | null {
  const { post } = useData();
  const key = `${viewerId}|${snap.today}|${snap.stamp ?? ""}|${snap.preview?.clock ?? ""}`;
  const [res, setRes] = useState<{ key: string; r: RecommendationsResult } | null>(null);
  useEffect(() => {
    let live = true;
    post<RecommendationsResult>("/api/recommendations", { actorId: viewerId })
      .then((r) => live && setRes({ key, r }))
      .catch(() => live && setRes({ key, r: { byJoiner: {}, reason: "Couldn't reach the server" } }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return res?.key === key ? res.r : (res?.r ?? null);
}

const ICON: Record<RecKind, typeof BookOpen> = { refresher: RotateCcw, topic: BookOpen, buddy: MessageCircle, next: GraduationCap };
const KIND_LABEL: Record<RecKind, string> = { refresher: "Refresher", topic: "Read", buddy: "Talk", next: "Next up" };

export function RecommendedCard({ snap, me, onOpen }: { snap: Snapshot; me: Employee; onOpen: (docId: string) => void }) {
  const r = useRecommendations(snap, me.id);
  const items = r?.byJoiner[me.id];
  const buddy = (id: string | null) => snap.employees.find((e) => e.id === id);
  return (
    <Section title="Recommended for you" subtitle="Picked from your checks, pulses, surveys and plan — each with its reason" icon={Sparkles} info="recommended" action={items?.length && r?.reason && items.some((i) => i.source === "rules") ? <OfflineChip reason={r.reason} /> : undefined}>
      {!r ? (
        <Skeleton rows={3} />
      ) : !items?.length ? (
        <Empty title="You're up to date">No missed questions, no low pulse or survey to follow up, and nothing waiting in your learning plan.</Empty>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => {
            const Icon = ICON[i.kind];
            const person = buddy(i.person_id);
            return (
              <li key={i.id} className="flex flex-col gap-2 rounded-[12px] border-[1.5px] border-line px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <Icon className="hidden h-4 w-4 shrink-0 text-accent-text sm:block" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip">{KIND_LABEL[i.kind]}</span>
                    <span className="font-semibold">{i.title}</span>
                  </div>
                  {i.sections.length > 0 && <p className="meta mt-0.5">Section{i.sections.length === 1 ? "" : "s"}: {i.sections.join(" · ")}</p>}
                  <p className="mt-0.5 text-fg-2">
                    <span className="font-semibold">Why:</span> {i.why}{" "}
                    {i.source === "llm" && <AiWordedChip />}
                  </p>
                </div>
                {i.doc_id ? (
                  <button type="button" className="btn btn-sm shrink-0 self-start sm:self-center" onClick={() => onOpen(i.doc_id!)}>
                    Open
                  </button>
                ) : person ? (
                  <SectionLink to="your-people" className="btn btn-sm shrink-0 self-start sm:self-center">
                    See {person.name.split(" ")[0]}
                  </SectionLink>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function AiWordedChip() {
  return (
    <span className="chip ml-1 align-middle" title="Reworded by AI from the rule's reason — same facts and numbers, checked before it is shown.">
      <Sparkles className="h-3 w-3" aria-hidden /> AI-worded
    </span>
  );
}

function OfflineChip({ reason }: { reason: string }) {
  return (
    <span className="chip bg-warn-soft" title={`The reasons use the standard wording — ${plainOfflineReason(reason)}.`}>
      AI offline
    </span>
  );
}

/** Manager's joiner card: the top recommendation and its reason in one line; the others on hover. */
export function RecommendationLine({ items }: { items: Recommendation[] | undefined }) {
  if (!items) return <Skeleton rows={1} className="h-5" />;
  if (!items.length) return <p className="meta">Recommended: nothing to follow up — learning is up to date.</p>;
  const [top, ...rest] = items;
  const line = (
    <p className="meta line-clamp-2">
      <GraduationCap className="mr-1 inline h-4 w-4 align-text-bottom text-accent-text" aria-hidden />
      <span className="font-semibold text-fg">Recommended: {top.title}.</span> {top.why_manager}
      {rest.length > 0 && <span className="ml-1 underline decoration-dotted">+{rest.length} more</span>}
    </p>
  );
  if (!rest.length) return line;
  return (
    <Tip content={<TipBody title="Also recommended" lines={rest.map((x) => `${x.title}: ${x.why_manager}`)} />}>
      <button type="button" className="block w-full rounded-[8px] text-left">
        {line}
      </button>
    </Tip>
  );
}
