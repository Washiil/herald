/**
 * Who the panel acts for, and what they may change: the monarch anything, a courtier only their own tasks and Studio
 * sessions (everything else stays theirs to read). Every requester here is made by Herald, frozen, from what the server
 * knows (the session's user and the role looked up for the request, a row's owner), never from anything a client sends.
 */
import type { Herald } from "../bot/herald.ts";
import { isCourtier, type Requester, type TaskOwners, taskPermission, taskRefusal } from "../court/index.ts";
import type { StudioSessionRow, TaskRow } from "../db/index.ts";
import type { SessionUser } from "./api.ts";
import { apiError } from "./registry.ts";

/** Whom an owner id stands for: the monarch for none (as "admin UI", as the panel always has), else the courtier. */
function ownerFor(herald: Herald, userId: string | null): Requester {
  return userId === null ? herald.monarch("admin UI") : herald.courtier(userId);
}

/** Whom a signed-in person's requests act for: the monarch, or the courtier. */
export function requesterOf(herald: Herald, user: SessionUser): Requester {
  return ownerFor(herald, user.role === "monarch" ? null : user.id);
}

/** Whether `requester` is still in the court (the monarch always is): asked again just before something lasting is made for them. */
export function inCourt(herald: Herald, requester: Requester): boolean {
  return !isCourtier(requester) || herald.store.isCourtier(requester.id);
}

/** Who owns each task, as its row says, whatever its status (the TaskManager knows only the active ones'). */
const taskRows = (herald: Herald): TaskOwners => ({ ownerOf: (id) => herald.store.getTask(id)?.owner_id });

/**
 * The 403 saying task `id` is someone else's, if `requester` is a courtier and it isn't theirs; else null (a missing task
 * is the route's to answer).
 */
export function changeRefusal(herald: Herald, id: string, requester: Requester): Response | null {
  const permission = taskPermission(taskRows(herald), id, requester);
  if (permission !== "not-yours") return null;
  return apiError(taskRefusal(permission, id)!, 403);
}

/**
 * Whom a Studio session acts for, whoever is at it: its owner, a courtier (even one dismissed since, so the monarch at it
 * can't lift their limits), or the monarch for a session without one (theirs, as every session from before owners were kept is).
 */
export function sessionOwner(herald: Herald, session: StudioSessionRow): Requester {
  return ownerFor(herald, session.user_id);
}

/**
 * The task a session is linked to: undefined if it's linked to none, null if that task is gone (only Herald's tables
 * edited by hand do that), else its row.
 */
function linkedTask(herald: Herald, session: StudioSessionRow): TaskRow | null | undefined {
  return session.task_id === null ? undefined : herald.store.getTask(session.task_id);
}

/** What a task started from a session is: whose (`owner`), and the task whose decree wrote its code, if one did. */
export interface StartedFor {
  owner: Requester;
  /** Carried to the new task, which then may issue no decrees either (TaskRow.written_by_task: sticky by design). */
  writtenByTask: string | null;
}

/**
 * What a task started from a session is: owned by the linked task's courtier, else the session's, else the monarch, and
 * marked as the linked task is; null if the linked task is gone, as whose code it holds can't be told. The invariant (with
 * linkRefusal): code a courtier wrote or owns never starts as the monarch, nor code a task's decree wrote free to issue decrees.
 * It holds because a task's owner never changes, nor its mark once set (updates keep both).
 */
export function startFor(herald: Herald, session: StudioSessionRow): StartedFor | null {
  const linked = linkedTask(herald, session);
  if (linked === null) return null;
  return { owner: ownerFor(herald, linked?.owner_id ?? session.user_id), writtenByTask: linked?.written_by_task ?? null };
}

/** The 409 for a session linked to a task that's gone: it can neither start nor move, as whose code it holds can't be told. */
export function goneLink(session: StudioSessionRow): Response {
  return apiError(
    `The task this session was linked to (${session.task_id}) is gone, so whose code it holds can't be told: put it in a new session.`,
    409,
  );
}

/**
 * Why a session may not be linked to task `taskId` (or to none, for null), or null if it may: the task must be one the
 * session's owner may change; a session holding the code of a task a task's decree wrote stays linked to tasks so marked,
 * and one of the monarch's holding a courtier's task's code stays linked to that courtier's tasks, so what it starts stays
 * so (see startFor); and one linked to a task that's gone stays as it is (goneLink).
 */
export function linkRefusal(herald: Herald, session: StudioSessionRow, taskId: string | null): Response | null {
  const notTheirs = taskId === null ? null : changeRefusal(herald, taskId, sessionOwner(herald, session));
  if (notTheirs) return notTheirs;
  const linked = linkedTask(herald, session);
  if (linked === null) return goneLink(session);
  const target = taskId === null ? null : herald.store.getTask(taskId);
  if (linked?.written_by_task && !target?.written_by_task) {
    return apiError(
      "This session holds code a task's decree wrote, so it stays linked to tasks that can't issue decrees: to start the code as one that may, put it in a new session.",
      403,
    );
  }
  const held = linked?.owner_id ?? null;
  if (held === null || held === session.user_id) return null;
  if ((target?.owner_id ?? null) === held) return null;
  return apiError(
    "This session holds a courtier's task's code, so it stays linked to their tasks: to start the code as your own, put it in a new session.",
    403,
  );
}

/** Whether `requester` may see and touch a session: the monarch every one, a courtier only their own. */
export function mayTouchSession(session: StudioSessionRow, requester: Requester): boolean {
  return !isCourtier(requester) || session.user_id === requester.id;
}
