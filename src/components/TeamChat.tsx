"use client";
// "Open cohort channel" → an in-app "Where does your company chat?" panel (joiners) and a demo team-chat setting (HR).
// Generic chat icons only — no brand logos. No external link: choosing an app only shows a note.
import { Hash, MessageCircle, MessagesSquare, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readTeamChat, saveTeamChat, TEAM_CHATS, teamChatName, teamChatNote, teamChatStatus, type TeamChatId } from "@/lib/teamChat";
import { Modal } from "./ui";

const ICON: Record<TeamChatId, typeof MessageCircle> = { slack: Hash, teams: Users, google_chat: MessagesSquare };

export function CohortChannelButton({ cohort }: { cohort: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    btn.current?.focus(); // back to where the person was
  };
  return (
    <span className="flex flex-col items-end gap-0.5">
      <button ref={btn} type="button" className="btn btn-sm" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <MessageCircle className="h-4 w-4" aria-hidden /> Open cohort channel
      </button>
      <span className="meta text-[12px]">Demo — no real chat is connected</span>
      {open && <ChannelPanel cohort={cohort} onClose={close} />}
    </span>
  );
}

function ChannelPanel({ cohort, onClose }: { cohort: string; onClose: () => void }) {
  const [picked, setPicked] = useState<TeamChatId | null>(null);
  const [hrPick] = useState<TeamChatId | null>(() => (typeof window === "undefined" ? null : readTeamChat()));
  const first = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (picked ? close : first).current?.focus();
  }, [picked]);
  return (
    <Modal title="Where does your company chat?" onClose={onClose}>
      {!picked ? (
        <>
          <p className="meta mb-3">Pick your company&apos;s chat app to open the channel for your joining group.</p>
          <ul className="space-y-2">
            {TEAM_CHATS.map((c, i) => {
              const Icon = ICON[c.id];
              return (
                <li key={c.id}>
                  <button ref={i === 0 ? first : undefined} type="button" className="btn w-full min-h-11 justify-start" onClick={() => setPicked(c.id)}>
                    <Icon className="h-4 w-4" aria-hidden /> {c.name}
                    {hrPick === c.id && <span className="meta ml-auto text-[12px]">Picked by HR (demo)</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <>
          <p className="panel p-3" role="status">
            {teamChatNote(picked, cohort)}
          </p>
          <p className="meta mt-2">Nothing was opened or sent — this stays inside Pravah.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button ref={close} type="button" className="btn btn-primary min-h-11" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn min-h-11" onClick={() => setPicked(null)}>
              Choose another
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** HR, in Joiner Circle moderation: the company's chat app — a demo setting, saved in this browser only. */
export function TeamChatSetting() {
  const [value, setValue] = useState<TeamChatId | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
    setValue(readTeamChat());
  }, []);
  const set = (id: TeamChatId | null) => {
    setValue(id);
    saveTeamChat(id);
  };
  return (
    <fieldset className="panel p-3">
      <legend className="px-1 font-semibold">{teamChatStatus(value)}</legend>
      <p className="meta mb-2">Demo setting only: saved in this browser, nothing is connected or sent. In this demo, a joiner opening their cohort channel in the same browser sees your pick marked.</p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {[...TEAM_CHATS.map((c) => ({ id: c.id as TeamChatId | null, name: c.name })), { id: null, name: "Not connected" }].map((o) => (
          <label key={o.id ?? "none"} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input type="radio" name="team-chat" checked={value === o.id} onChange={() => set(o.id)} className="h-4 w-4 accent-[var(--accent)]" />
            {o.name}
          </label>
        ))}
      </div>
      {value && <p className="meta mt-1 text-[12px]">In a real company, joiners would open the {teamChatName(value)} channel for their group.</p>}
    </fieldset>
  );
}
