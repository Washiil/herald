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

/** Anything that can say who owns a task: the courtier's id, null for the monarch's, undefined if none. */
export interface TaskOwners {
  ownerOf(id: string): string | null | undefined;
}

/** Whether `requester` may cancel, change or read task `id`: the monarch may touch any task, a courtier only their own. */
export type TaskPermission = "ok" | "missing" | "not-yours";

export function taskPermission(tasks: TaskOwners, id: string, requester: Requester): TaskPermission {
  const owner = tasks.ownerOf(id);
  if (owner === undefined) return "missing";
  if (isCourtier(requester) && owner !== requester.id) return "not-yours";
  return "ok";
}

/** Why `requester` may not touch task `id` (there's no such active task, or it's someone else's), or null if they may. */
export function taskRefusal(tasks: TaskOwners, id: string, requester: Requester): string | null {
  const permission = taskPermission(tasks, id, requester);
  if (permission === "missing") return `No active task with id ${id}.`;
  if (permission === "not-yours") return `Task ${id} belongs to someone else; a courtier may only touch their own tasks.`;
  return null;
}
