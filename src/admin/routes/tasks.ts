import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { cancelTaskFor, ownerIdOf, type Requester } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { formatResult } from "../../runtime/sandbox.ts";
import type { TaskChange } from "../../runtime/tasks/index.ts";
import { DAY_MS } from "../../util/time.ts";
import type { TaskCreateResponse, TaskDetail, TaskEditResponse, TasksResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { changeRefusal, inCourt, requesterOf } from "../court.ts";
import { decreesIssuedBy } from "../queries.ts";
import { apiError, route } from "../registry.ts";
import { decreeSummaries, taskSummaries } from "../views.ts";

/** Tasks that ended this recently (finished, errored or cancelled) are listed with the active ones. */
const ENDED_WINDOW_MS = 7 * DAY_MS;
const MAX_ENDED = 50;
const ENDED: TaskStatus[] = ["done", "error", "cancelled"];
/** How many of the decrees a task issued its page lists. */
const ISSUED_DECREES = 10;

/**
 * An active task's row that `requester` may change, or the response saying why not: there's no such task (404), it has
 * ended (409), or it's someone else's and they're a courtier (403).
 */
function editable(herald: Herald, id: string, requester: Requester): TaskRow | Response {
  const row = herald.store.getTask(id);
  if (!row) return apiError("No such task.", 404);
  if (row.status !== "active") return apiError(`Task ${id} has ended (${row.status}), so it can't be changed.`, 409);
  return changeRefusal(herald, id, requester) ?? row;
}

/**
 * Tasks whose code the panel is swapping now (a save or a restart): one at a time each, so a second can't swap out the first
 * part way through its setup. It's refused rather than queued, as a setup may wait on anything.
 */
const swapping = new Set<string>();

/**
 * Swaps a running task's code (rolling back if the new setup fails), set up as its owner; null if it isn't running, and the
 * 409 if the panel is swapping it already. Neither this nor createTask runs anything as whoever is signed in: who a task's
 * code runs as is its row's to say, as TaskManager runs every piece of it (setup, handlers, what it hands Herald) as the
 * owner the row names (its runAs), now and after every restart. Herald's own steps around the setup are its own.
 */
async function applyLive(herald: Herald, id: string, change: TaskChange): Promise<TaskEditResponse | Response | null> {
  if (swapping.has(id)) {
    return apiError(
      `A save or restart of task ${id} is still running its setup (which may take up to a minute); try again once it's done.`,
      409,
    );
  }
  swapping.add(id);
  try {
    const update = await herald.tasks.update(id, change);
    if (!update) return null;
    return { applied: "live", rolledBack: update.rolledBack, result: formatResult(update.result), running: herald.tasks.has(id) };
  } finally {
    swapping.delete(id);
  }
}

/** What a new task is made from. */
export const newTask = z.object({
  code: codeSchema,
  description: z.string().trim().min(1).max(200),
  guildId: z.string().max(64).optional(),
});

/** A new task as the panel made it, and the server it went in (null if Herald is in none). */
export type CreatedTask = TaskCreateResponse & { guildId: string | null };

/** Why nothing lasting was made for a courtier dismissed while it was being made (or before, for a session of theirs). */
const DISMISSED = "The task's owner is no longer in the court, so it wasn't started.";

/**
 * Makes a task of `owner`'s as a decree would (TaskManager.create): checked like any code, saved as theirs, then its setup
 * runs now, as them, in `guildId`'s server (the home one if left out; court membership isn't per server, so any Herald is in);
 * a failed setup leaves it errored. A courtier's gets a courtier's ctx and runs held to courtier limits, then and after every
 * restart, as its row names them. `writtenByTask` carries the mark of code a task's decree wrote (from the Studio session's
 * linked task): the new task may then issue no decrees either. The refusal, if it can't: also if a courtier owner isn't in
 * the court (dismissed meanwhile: a task that was already being set up is cancelled, as dismissing them would have).
 */
export async function createTask(
  herald: Herald,
  { code, description, guildId }: z.infer<typeof newTask>,
  owner: Requester,
  writtenByTask: string | null = null,
): Promise<CreatedTask | Response> {
  const refused = codeRefusal(code);
  if (refused) return refused;
  const guild = guildId === undefined ? herald.homeGuild() : herald.client.guilds.cache.get(guildId);
  if (guildId !== undefined && !guild) return apiError("Herald isn't in that server.", 400);
  const ctx = await herald.buildCtx({ requester: owner, guild: guild ?? null, channel: null });
  if (!inCourt(herald, owner)) return apiError(DISMISSED, 409);
  const ownerId = ownerIdOf(owner);
  const guildOf = guild?.id ?? null;
  const { id, result } = await herald.tasks.create({ description, code, commandId: null, ctx, ownerId, guildId: guildOf, writtenByTask });
  if (!inCourt(herald, owner)) {
    herald.tasks.cancel(id); // dismissing them cancels their active tasks, but this one may not have been saved as active yet
    return apiError(DISMISSED, 409);
  }
  const outcome = !result.ok ? "failed" : herald.tasks.has(id) ? "running" : "finished";
  return { id, outcome, result: formatResult(result), guildId: guild?.id ?? null };
}

/**
 * Tasks: running, dormant and recently ended; their code can be changed, and they can be restarted or cancelled. The court
 * reads every one; anyone in it may start a task of their own, and a courtier may change only their own.
 */
export const taskRoutes = [
  route({
    method: "GET",
    path: "/api/tasks",
    // Active rows are the running tasks plus the dormant ones; taskSummaries marks which are running.
    run: ({ herald: h }): TasksResponse =>
      taskSummaries(h, [...h.store.activeTasks(), ...h.store.endedTasks(Date.now() - ENDED_WINDOW_MS, null, MAX_ENDED, ENDED)]),
  }),
  route({
    method: "POST",
    path: "/api/tasks",
    access: "court",
    body: newTask,
    run: ({ herald, body, user }) => createTask(herald, body, requesterOf(herald, user!)),
  }),
  route({
    method: "GET",
    path: "/api/tasks/:id",
    run: ({ herald, params }): TaskDetail | Response => {
      const row = herald.store.getTask(params.id!);
      if (!row) return apiError("No such task.", 404);
      const [summary] = taskSummaries(herald, [row]);
      const issued = decreeSummaries(herald, decreesIssuedBy(herald.store.db, row.id, ISSUED_DECREES));
      return { ...summary!, code: row.code, state: JSON.parse(row.state), issued };
    },
  }),
  route({
    method: "PUT",
    path: "/api/tasks/:id",
    access: "court",
    // Code, state keys, or both: setting state alone reruns the task's current code with those keys set. A description
    // alone renames it, without running anything. Whichever it is, only the owner or the monarch may.
    body: z
      .object({
        code: codeSchema.optional(),
        description: z.string().trim().min(1).max(200).optional(),
        state: z.record(z.string(), z.unknown()).optional(),
      })
      .refine(
        (b) => b.code !== undefined || b.state !== undefined || b.description !== undefined,
        "Send the code, state keys or a description.",
      ),
    run: async ({ herald, params, body, user }): Promise<TaskEditResponse | Response> => {
      const requester = requesterOf(herald, user!);
      const row = editable(herald, params.id!, requester);
      if (row instanceof Response) return row;
      if (body.code === undefined && body.state === undefined) {
        herald.store.renameTask(row.id, body.description!);
        return { applied: "renamed", rolledBack: false, result: null, running: herald.tasks.has(row.id) };
      }
      const refused = body.code === undefined ? null : codeRefusal(body.code);
      if (refused) return refused;
      const code = body.code ?? row.code;
      const live = await applyLive(herald, row.id, { ...body, code });
      if (live) return live;
      // Active but not running (e.g. in safe mode): saved as it is, it takes effect on the next start. Not while
      // tasks are being restored, though: the restore has already read this row and would start its old code. Nor if
      // it ended or was changed while the live swap was being set up (cancelled, say, as its courtier was dismissed).
      if (herald.tasks.restoring) return apiError("Herald is restoring tasks; try again in a moment.", 409);
      const still = editable(herald, row.id, requester);
      if (still instanceof Response) return still;
      if (herald.tasks.has(row.id)) return apiError(`Task ${row.id} was changed meanwhile; try again.`, 409);
      // (Only new code or a new description is a change that clears the last error; new state isn't.)
      if (body.code !== undefined || body.description !== undefined) {
        herald.store.updateTask(row.id, { code, description: body.description ?? row.description });
      }
      if (body.state) herald.store.saveTaskState(row.id, { ...JSON.parse(row.state), ...body.state });
      return { applied: "saved", rolledBack: false, result: null, running: false };
    },
  }),
  route({
    method: "POST",
    path: "/api/tasks/:id/restart",
    access: "court",
    run: async ({ herald, params, user }): Promise<TaskEditResponse | Response> => {
      const requester = requesterOf(herald, user!);
      const row = editable(herald, params.id!, requester);
      if (row instanceof Response) return row;
      const restarted = await applyLive(herald, row.id, { code: row.code });
      return restarted ?? apiError(`Task ${row.id} isn't running (Herald may be in safe mode), so it can't be restarted.`, 409);
    },
  }),
  route({
    method: "POST",
    path: "/api/tasks/:id/cancel",
    access: "court",
    run: ({ herald, params, user }) => {
      const id = params.id!;
      const requester = requesterOf(herald, user!);
      if (!herald.store.getTask(id)) return apiError("No such task.", 404);
      const notYours = changeRefusal(herald, id, requester);
      if (notYours) return notYours;
      const refused = cancelTaskFor(herald.tasks, id, requester);
      return refused ? apiError(refused, 409) : { cancelled: true };
    },
  }),
];
