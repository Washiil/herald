import type { TaskStatus } from "../../db/index.ts";
import { DAY_MS } from "../../util/time.ts";
import type { TaskDetail, TasksResponse } from "../api.ts";
import { apiError, route } from "../registry.ts";
import { taskSummaries } from "../views.ts";

/** Tasks that ended this recently (finished, errored or cancelled) are listed with the active ones. */
const ENDED_WINDOW_MS = 7 * DAY_MS;
const MAX_ENDED = 50;
const ENDED: TaskStatus[] = ["done", "error", "cancelled"];

/** Tasks: running, dormant and recently ended. Read-only for now. */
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
];
