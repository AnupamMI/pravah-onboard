// The icon for each "What's inside" item: the card grid (src/app/page.tsx) and the bookshelf's spines
// (src/components/Bookshelf.tsx) use the same ones. A plain module, so both the server page and the client shelf
// can import it.
import { Brain, ClipboardCheck, History, Inbox, LogOut, Mail, Map as MapIcon, MapPin, Plug, Route, Sunrise, Users, type LucideIcon } from "lucide-react";
import type { INSIDE } from "@/lib/landingCopy";

export const INSIDE_ICON: Record<(typeof INSIDE)[number]["key"], LucideIcon> = { journey: Route, ai: Inbox, checks: ClipboardCheck, exit: LogOut, relocation: MapPin, circle: Users, plan: MapIcon, pack: Mail, past: History, learn: Brain, hrms: Plug, brief: Sunrise };
