import { AsyncLocalStorage } from "node:async_hooks";

export type Role = "monarch" | "courtier";

/** Who a decree, order or task is acting for. */
export interface Requester {
  id: string;
  role: Role;
  name: string;
}

/**
 * Tracks who the code running right now acts for. It follows awaits and timers, and task event
 * handlers are run inside it explicitly, so the guards always know whose code is calling.
 */
export const acting = new AsyncLocalStorage<Requester>();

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

/** Who owns what `requester` makes (a task, an order): the courtier's id, or null for the monarch's. */
export function ownerIdOf(requester: Requester): string | null {
  return isCourtier(requester) ? requester.id : null;
}

/** Whether a requester may touch something: the monarch may touch anything, a courtier only their own. */
export type Permission = "ok" | "missing" | "not-yours";

/** `owner` is the courtier's id, null for the monarch's, or undefined if there's no such thing. */
export function ownerPermission(owner: string | null | undefined, requester: Requester): Permission {
  if (owner === undefined) return "missing";
  if (isCourtier(requester) && owner !== requester.id) return "not-yours";
  return "ok";
}

/** Anything that can say who owns a task: the courtier's id, null for the monarch's, undefined if none. */
export interface TaskOwners {
  ownerOf(id: string): string | null | undefined;
}

/** Whether `requester` may cancel, change or read task `id`. */
export function taskPermission(tasks: TaskOwners, id: string, requester: Requester): Permission {
  return ownerPermission(tasks.ownerOf(id), requester);
}

/** Why `requester` may not touch task `id` (there's no such active task, or it's someone else's), or null if they may. */
export function taskRefusal(tasks: TaskOwners, id: string, requester: Requester): string | null {
  const permission = taskPermission(tasks, id, requester);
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

/**
 * Who a cast order runs as: its caster, but held to courtier limits if a courtier saved it (`ownerId`),
 * so a courtier can't write code the monarch then runs with full powers. ctx.requester still names the caster.
 */
export function orderRunner(caster: Requester, ownerId: string | null): Requester {
  if (ownerId === null || isCourtier(caster)) return caster;
  return { ...caster, role: "courtier" };
}
