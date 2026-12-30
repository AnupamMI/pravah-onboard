// The HR groups' code, loaded only when needed (idle time, or hover / focus on a group in the sidebar).
// Overview is part of the dashboard itself and renders straight away.
export const TAB_IMPORTS = {
  people: () => import("./PeopleTab"),
  feedback: () => import("./FeedbackTab"),
  ai: () => import("./AiTab"),
  tools: () => import("./ToolsTab"),
} as const;

export function warmGroup(id: string) {
  if (id in TAB_IMPORTS) void TAB_IMPORTS[id as keyof typeof TAB_IMPORTS]();
}
