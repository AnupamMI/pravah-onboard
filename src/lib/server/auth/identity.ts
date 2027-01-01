// Who is asking. DEMO_MODE (default): the claimed id (?as= / actorId), as in the public demo. Real login
// (DEMO_MODE=false): ONLY the verified session — the claimed id is ignored — mapped to an employee by auth_user_id,
// or on first login by a verified email that matches the HRMS record (which then gets linked). Role and team always
// come from the employees record, never from the client.
import "server-only";
import { isDemoMode } from "@/lib/authMode";
import type { Employee } from "@/lib/types";
import { ActionError } from "../actions";
import { getStore, type Store } from "../store";
import { sessionUser, type SessionUser } from "./session";

export const SIGN_IN = "Sign in to continue";

/** The employee a verified user is; links auth_user_id on first login by verified email. */
export async function employeeForUser(user: SessionUser, store: Store = getStore()): Promise<Employee | null> {
  const people = await store.all<Employee>("employees");
  const linked = people.find((e) => e.auth_user_id === user.id);
  if (linked) return linked;
  if (!user.email || !user.emailVerified) return null;
  const match = people.find((e) => !e.auth_user_id && e.email?.trim().toLowerCase() === user.email!.trim().toLowerCase());
  if (!match) return null;
  await store.update("employees", match.id, { auth_user_id: user.id });
  return { ...match, auth_user_id: user.id };
}

/** The signed-in employee (real login), or null. */
export async function sessionEmployee(req?: Request, store: Store = getStore()): Promise<Employee | null> {
  const user = await sessionUser(req);
  return user ? employeeForUser(user, store) : null;
}

/** The acting person's id: the claim in demo mode; otherwise the session's (401 without one). */
export async function resolveActorId(req: Request | undefined, claimed: string | null | undefined, store: Store = getStore()): Promise<string> {
  if (isDemoMode()) return claimed ?? "";
  const me = await sessionEmployee(req, store);
  if (!me) throw new ActionError(SIGN_IN, 401);
  return me.id;
}

/** GET routes: the person a query parameter claims (demo) or the session's person (real login); "" if none. */
export async function requestActor(req: Request, param: "actorId" | "as" = "actorId", store: Store = getStore()): Promise<string> {
  if (isDemoMode()) return new URL(req.url).searchParams.get(param) ?? "";
  return (await sessionEmployee(req, store))?.id ?? "";
}
