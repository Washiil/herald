import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { acting, cancelTaskFor } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { formatResult } from "../../runtime/sandbox.ts";
import type { TaskChange } from "../../runtime/tasks/index.ts";
import { DAY_MS } from "../../util/time.ts";
import type { TaskDetail, TaskEditResponse, TasksResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { apiError, route } from "../registry.ts";
import { taskSummaries } from "../views.ts";

/** Tasks that ended this recently (finished, errored or cancelled) are listed with the active ones. */
const ENDED_WINDOW_MS = 7 * DAY_MS;
const MAX_ENDED = 50;
const ENDED: TaskStatus[] = ["done", "error", "cancelled"];

/** Who the panel acts as. */
const admin = (herald: Herald) => herald.monarch("admin UI");

/** An active task's row, or the response saying why it can't be changed. */
function editable(herald: Herald, id: string): TaskRow | Response {
  const row = herald.store.getTask(id);
  if (!row) return apiError("No such task.", 404);
  if (row.status !== "active") return apiError(`Task ${id} has ended (${row.status}), so it can't be changed.`, 409);
  return row;
}

/**
 * Swaps a running task's code (rolling back if the new setup fails); null if it isn't running. It runs as
 * the panel, but a courtier's task still runs its setup as its owner, held to courtier limits (TaskManager's runAs).
 */
async function applyLive(herald: Herald, id: string, change: TaskChange): Promise<TaskEditResponse | null> {
  const update = await acting.run(admin(herald), () => herald.tasks.update(id, change));
  if (!update) return null;
  return { applied: "live", rolledBack: update.rolledBack, result: formatResult(update.result), running: herald.tasks.has(id) };
}

/** Tasks: running, dormant and recently ended; their code can be changed, and they can be restarted or cancelled. */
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
    run: ({ herald, params }): TaskDetail | Response => {
      const row = herald.store.getTask(params.id!);
      if (!row) return apiError("No such task.", 404);
      const [summary] = taskSummaries(herald, [row]);
      return { ...summary!, code: row.code, state: JSON.parse(row.state) };
    },
  }),
  route({
    method: "PUT",
    path: "/api/tasks/:id",
    // Code, state keys, or both: setting state alone reruns the task's current code with those keys set.
    body: z
      .object({
        code: codeSchema.optional(),
        description: z.string().trim().min(1).max(200).optional(),
        state: z.record(z.string(), z.unknown()).optional(),
      })
      .refine((b) => b.code !== undefined || b.state !== undefined, "Send the code, state keys, or both."),
    run: async ({ herald, params, body }): Promise<TaskEditResponse | Response> => {
      const row = editable(herald, params.id!);
      if (row instanceof Response) return row;
      const refused = body.code === undefined ? null : codeRefusal(body.code);
      if (refused) return refused;
      const code = body.code ?? row.code;
      const live = await applyLive(herald, row.id, { ...body, code });
      if (live) return live;
      // Active but not running (e.g. in safe mode): saved as it is, it takes effect on the next start. Not while
      // tasks are being restored, though: the restore has already read this row and would start its old code.
      if (herald.tasks.restoring) return apiError("Herald is restoring tasks; try again in a moment.", 409);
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
    run: async ({ herald, params }): Promise<TaskEditResponse | Response> => {
      const row = editable(herald, params.id!);
      if (row instanceof Response) return row;
      const restarted = await applyLive(herald, row.id, { code: row.code });
      return restarted ?? apiError(`Task ${row.id} isn't running (Herald may be in safe mode), so it can't be restarted.`, 409);
    },
  }),
  route({
    method: "POST",
    path: "/api/tasks/:id/cancel",
    run: ({ herald, params }) => {
      const id = params.id!;
      if (!herald.store.getTask(id)) return apiError("No such task.", 404);
      const refused = cancelTaskFor(herald.tasks, id, admin(herald));
      return refused ? apiError(refused, 409) : { cancelled: true };
    },
  }),
];
