import { AsyncLocalStorage } from "node:async_hooks";

export type Role = "monarch" | "courtier";

/** Who a decree or task is acting for. */
export interface Requester {
  id: string;
  role: Role;
  name: string;
}

/**
 * A requester no one can change. Herald decides by requesters (who is acting, what they may cancel, whose a new task is),
 * and generated code can reach one (ctx.requester), so every requester is made with this, as a fresh, frozen object
 * holding only plain values.
 */
export function fixedRequester(r: Requester): Readonly<Requester> {
  return Object.freeze({ id: String(r.id), role: r.role, name: String(r.name) });
}

/**
 * Tracks who the code running right now acts for. It follows awaits and timers, and task event
 * handlers are run inside it explicitly, so the guards always know whose code is calling.
 */
export const acting = new AsyncLocalStorage<Requester>();

/** Runs `fn` outside whoever is acting, as Herald's own work: for what someone's code sets off but doesn't do itself. */
export function outsideActing<T>(fn: () => T): T {
  return acting.exit(fn);
}

export class CourtierForbiddenError extends Error {
  constructor(what: string) {
    super(`Courtiers may not do that (${what}). Only the monarch may.`);
    this.name = "CourtierForbiddenError";
  }
}

export function isMonarch(requester: Requester): boolean {
  return requester.role === "monarch";
}

export function isCourtier(requester: Requester | undefined): boolean {
  return requester?.role === "courtier";
}

/** Who owns what `requester` makes (a task): the courtier's id, or null for the monarch's. */
export function ownerIdOf(requester: Requester): string | null {
  return isCourtier(requester) ? requester.id : null;
}

/** Whether a requester may touch something: the monarch may touch anything, a courtier only their own. */
export type Permission = "ok" | "missing" | "not-yours";

/** `owner` is the courtier's id, null for the monarch's, or undefined if there's no such thing. */
function ownerPermission(owner: string | null | undefined, requester: Requester): Permission {
  if (owner === undefined) return "missing";
  if (isCourtier(requester) && owner !== requester.id) return "not-yours";
  return "ok";
}

/** Anything that can say who owns a task: the courtier's id, null for the monarch's, undefined if none. */
export interface TaskOwners {
  ownerOf(id: string): string | null | undefined;
}

/**
 * What a requester would do with a task: read it (its code and state), which anyone in the court may do to any task, or
 * change it (update or cancel it), which a courtier may do only to their own.
 */
export type TaskAccess = "read" | "change";

/** Whether `requester` may read or change task `id`. */
export function taskPermission(tasks: TaskOwners, id: string, requester: Requester, access: TaskAccess = "change"): Permission {
  const owner = tasks.ownerOf(id);
  if (access === "read") return owner === undefined ? "missing" : "ok";
  return ownerPermission(owner, requester);
}

/** Why `requester` may not read or change task `id` (there's no such active task, or it's someone else's), or null if they may. */
export function taskRefusal(tasks: TaskOwners, id: string, requester: Requester, access: TaskAccess = "change"): string | null {
  const permission = taskPermission(tasks, id, requester, access);
  if (permission === "missing") return `No active task with id ${id}.`;
  if (permission === "not-yours") return `Task ${id} belongs to someone else; a courtier may only touch their own tasks.`;
  return null;
}

/**
 * Cancels task `id` on `requester`'s behalf, as `stop <id>` does. Returns why it can't (no such active task,
 * or a courtier's who isn't its owner), or null once it's cancelled.
 */
export function cancelTaskFor(tasks: TaskOwners & { cancel(id: string): boolean }, id: string, requester: Requester): string | null {
  const refused = taskRefusal(tasks, id, requester);
  if (refused) return refused;
  tasks.cancel(id);
  return null;
}
