// "Connect your team chat" — a demo choice in place of a real chat link. Nothing is connected and nothing leaves the
// app: picking an option only shows a note. HR's choice is a demo setting, kept in this browser only (localStorage).
import { cohortLabel } from "./circle";

export const TEAM_CHATS = [
  { id: "slack", name: "Slack" },
  { id: "teams", name: "Microsoft Teams" },
  { id: "google_chat", name: "Google Chat" },
] as const;
export type TeamChatId = (typeof TEAM_CHATS)[number]["id"];

export const TEAM_CHAT_KEY = "pravah.teamChat.v1";

export const teamChatName = (id: TeamChatId) => TEAM_CHATS.find((c) => c.id === id)!.name;
export const isTeamChat = (v: unknown): v is TeamChatId => TEAM_CHATS.some((c) => c.id === v);

/** The note a joiner sees after picking a chat app for their cohort channel. */
export function teamChatNote(id: TeamChatId, cohort: string): string {
  return `Demo — not connected. In a real company this opens the ${teamChatName(id)} channel for the ${cohortLabel(cohort)}.`;
}

/** HR's status line for the demo setting. */
export function teamChatStatus(id: TeamChatId | null): string {
  return id ? `Team chat: ${teamChatName(id)} (demo — not connected)` : "Team chat: Not connected (demo)";
}

export function readTeamChat(): TeamChatId | null {
  try {
    const v = localStorage.getItem(TEAM_CHAT_KEY);
    return isTeamChat(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveTeamChat(id: TeamChatId | null) {
  try {
    if (id) localStorage.setItem(TEAM_CHAT_KEY, id);
    else localStorage.removeItem(TEAM_CHAT_KEY);
  } catch {}
}
