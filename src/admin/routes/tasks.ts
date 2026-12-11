import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import type { Requester } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { formatResult } from "../../runtime/sandbox.ts";
import type { TaskChange } from "../../runtime/tasks/index.ts";
import { DAY_MS } from "../../util/time.ts";
import type { TaskCancelled, TaskDetail, TaskEditRequest, TaskEditResponse, TasksResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { changeRefusal, requesterOf } from "../court.ts";
import { decreesIssuedBy } from "../queries.ts";
import { apiError, route, takes } from "../registry.ts";
import { taskId, taskName, taskOr404 } from "../tasks.ts";
import { decreeSummaries, taskSummaries } from "../views.ts";

/** Tasks that ended this recently (finished, errored or cancelled) are listed with the active ones. */
const ENDED_WINDOW_MS = 7 * DAY_MS;
const MAX_ENDED = 50;
const ENDED: TaskStatus[] = ["done", "error", "cancelled"];
/** How many of the decrees a task issued its page lists. */
const ISSUED_DECREES = 10;
/** The routes on one task. */
const params = z.object({ id: taskId });

/** What each route does to an active task, as its refusal says it can't be done to an ended one. */
const ENDED_REFUSAL = {
  change: "so it can't be changed",
  restart: "so it can't be restarted: start it again from the Studio",
  cancel: "so there's nothing to cancel",
} as const;

/**
 * An active task's row that `requester` may change (`what`, say restart, as ENDED_REFUSAL names it), or the response
 * saying why not: there's no such task (404), it has ended (409), or it's someone else's and they're a courtier (403).
 */
function editable(herald: Herald, id: string, requester: Requester, what: keyof typeof ENDED_REFUSAL = "change"): TaskRow | Response {
  const row = taskOr404(herald, id);
  if (row instanceof Response) return row;
  if (row.status !== "active") return apiError(`Task ${id} has ended (${row.status}), ${ENDED_REFUSAL[what]}.`, 409);
  return changeRefusal(herald, id, requester) ?? row;
}

/**
 * Tasks whose code the panel is swapping now (a save or a restart): one at a time each, so a second can't swap out the first
 * part way through its setup. It's refused rather than queued, as a setup may wait on anything.
 */
const swapping = new Set<string>();

/**
 * Swaps a running task's code (rolling back if the new setup fails); null if it isn't running, and the 409 if the panel is
 * swapping it already. It runs as its row names its owner, never as whoever is signed in.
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

/**
 * Tasks: running, dormant and recently ended; their code can be changed, and they can be restarted or cancelled. The court
 * reads every one, and a courtier may change only their own (new ones are started from the Studio).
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
    method: "GET",
    path: "/api/tasks/:id",
    params,
    run: ({ herald, params }): TaskDetail | Response => {
      const row = taskOr404(herald, params.id);
      if (row instanceof Response) return row;
      const [summary] = taskSummaries(herald, [row]);
      const issued = decreeSummaries(herald, decreesIssuedBy(herald.store.db, row.id, ISSUED_DECREES));
      return { ...summary!, code: row.code, state: JSON.parse(row.state), issued };
    },
  }),
  route({
    method: "PUT",
    path: "/api/tasks/:id",
    params,
    access: "court",
    // Code, state keys, or both: setting state alone reruns the task's current code with those keys set. A description
    // alone renames it, without running anything. Whichever it is, only the owner or the monarch may.
    body: takes<TaskEditRequest>()(
      z
        .object({
          code: codeSchema.optional(),
          description: taskName.min(1).optional(),
          state: z.record(z.string(), z.unknown()).optional(),
        })
        .refine(
          (b) => b.code !== undefined || b.state !== undefined || b.description !== undefined,
          "Send the code, state keys or a description.",
        ),
    ),
    run: async ({ herald, params, body, user }): Promise<TaskEditResponse | Response> => {
      const requester = requesterOf(herald, user);
      const row = editable(herald, params.id, requester);
      if (row instanceof Response) return row;
      if (body.code === undefined && body.state === undefined) {
        herald.tasks.rename(row.id, body.description!);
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
    params,
    access: "court",
    run: async ({ herald, params, user }): Promise<TaskEditResponse | Response> => {
      const requester = requesterOf(herald, user);
      const row = editable(herald, params.id, requester, "restart");
      if (row instanceof Response) return row;
      const restarted = await applyLive(herald, row.id, { code: row.code });
      return restarted ?? apiError(`Task ${row.id} isn't running (Herald may be in safe mode), so it can't be restarted.`, 409);
    },
  }),
  route({
    method: "POST",
    path: "/api/tasks/:id/cancel",
    params,
    access: "court",
    // As the other changes are: missing (404), ended (409) and someone else's (403) alike.
    run: ({ herald, params, user }): TaskCancelled | Response => {
      const row = editable(herald, params.id, requesterOf(herald, user), "cancel");
      if (row instanceof Response) return row;
      herald.tasks.cancel(row.id);
      return { cancelled: true };
    },
  }),
];
