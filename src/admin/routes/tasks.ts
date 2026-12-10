import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { acting, cancelTaskFor } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { formatResult } from "../../runtime/sandbox.ts";
import type { TaskChange } from "../../runtime/tasks/index.ts";
import { DAY_MS } from "../../util/time.ts";
import type { TaskCreateResponse, TaskDetail, TaskEditResponse, TasksResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { decreesIssuedBy } from "../queries.ts";
import { apiError, route } from "../registry.ts";
import { decreeSummaries, taskSummaries } from "../views.ts";

/** Tasks that ended this recently (finished, errored or cancelled) are listed with the active ones. */
const ENDED_WINDOW_MS = 7 * DAY_MS;
const MAX_ENDED = 50;
const ENDED: TaskStatus[] = ["done", "error", "cancelled"];
/** How many of the decrees a task issued its page lists. */
const ISSUED_DECREES = 10;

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

/** What a new task is made from. */
export const newTask = z.object({
  code: codeSchema,
  description: z.string().trim().min(1).max(200),
  guildId: z.string().max(64).optional(),
});

/** A new task as the panel made it, and the server it went in (null if Herald is in none). */
export type CreatedTask = TaskCreateResponse & { guildId: string | null };

/**
 * Makes a task of the monarch's as a decree would (TaskManager.create): checked like any code, saved, then its setup runs
 * now, in `guildId`'s server (the home one if left out); a failed setup leaves it errored. The refusal, if it can't.
 */
export async function createTask(herald: Herald, { code, description, guildId }: z.infer<typeof newTask>): Promise<CreatedTask | Response> {
  const refused = codeRefusal(code);
  if (refused) return refused;
  const guild = guildId === undefined ? herald.homeGuild() : herald.client.guilds.cache.get(guildId);
  if (guildId !== undefined && !guild) return apiError("Herald isn't in that server.", 400);
  const owner = admin(herald);
  const ctx = await herald.buildCtx({ requester: owner, guild: guild ?? null, channel: null });
  const { id, result } = await acting.run(owner, () =>
    herald.tasks.create({ description, code, commandId: null, ctx, guildId: guild?.id ?? null }),
  );
  const outcome = !result.ok ? "failed" : herald.tasks.has(id) ? "running" : "finished";
  return { id, outcome, result: formatResult(result), guildId: guild?.id ?? null };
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
    method: "POST",
    path: "/api/tasks",
    access: "monarch",
    body: newTask,
    run: ({ herald, body }) => createTask(herald, body),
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
    // Code, state keys, or both: setting state alone reruns the task's current code with those keys set. A description
    // alone renames it, without running anything.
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
    run: async ({ herald, params, body }): Promise<TaskEditResponse | Response> => {
      const row = editable(herald, params.id!);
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
