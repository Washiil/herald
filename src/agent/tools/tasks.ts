import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { isCourtier, type Requester, taskPermission } from "../../court/index.ts";
import { formatResult, type RunResult } from "../../runtime/sandbox.ts";
import type { TaskManager } from "../../runtime/tasks/manager.ts";
import { errorMessage } from "../../util/errors.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

/** Why `requester` may not touch task `id`, or null if they may. */
function taskRefusal(tasks: TaskManager, id: string, requester: Requester): string | null {
  const permission = taskPermission(tasks, id, requester);
  if (permission === "missing") return `No active task with id ${id}.`;
  if (permission === "not-yours") return `Task ${id} belongs to someone else; a courtier may only touch their own tasks.`;
  return null;
}

/** A setup run's console output, as a line to append to a tool's answer. */
function consoleNote(result: RunResult): string {
  return result.logs.length ? `\nConsole output:\n${result.logs.join("\n")}` : "";
}

export const createTaskTool: ToolDef = {
  create: (deps) =>
    betaZodTool({
      name: "create_task",
      description:
        "Save and start a persistent task. `code` is a setup script with `ctx`, `task` and `discord` in scope that registers behavior via task.on / task.every / task.at and keeps progress in task.state. It runs now and again on every restart. Returns the task id, or the error if setup failed (then nothing was saved as active).",
      inputSchema: z.object({
        description: z.string().describe("A short description shown in the task list, e.g. 'React 🔔 to Z's messages'."),
        code: z.string().describe("The setup script."),
      }),
      run: async ({ description, code }) => {
        const { ctx, tasks, commandId, requester } = deps;
        recordCode(deps, "create_task", description, code);
        const ownerId = isCourtier(requester) ? requester.id : null;
        const { id, result } = await tasks.create({ description, code, commandId, ctx, ownerId });
        if (!result.ok) return `Task setup FAILED, so the task is not running.\n${formatResult(result)}`;
        if (!tasks.has(id)) return `Task ${id} ran its setup and already finished.`;
        return `Task ${id} is active.${consoleNote(result)}`;
      },
    }),
};

export const readTaskTool: ToolDef = {
  create: ({ store, tasks, requester }) =>
    betaZodTool({
      name: "read_task",
      description: "Read an active task's current setup code, state and last error, e.g. before changing it with update_task.",
      inputSchema: z.object({ id: z.string() }),
      run: async ({ id }) => {
        const refused = taskRefusal(tasks, id, requester);
        if (refused) return refused;
        const row = store.getTask(id)!;
        return [
          `Task ${id}: ${row.description}${row.owner_id ? ` (courtier ${row.owner_id}'s)` : ""}`,
          `task.state: ${row.state}`,
          ...(row.last_error ? [`Last error: ${row.last_error}`] : []),
          `Setup code:\n${row.code}`,
        ].join("\n");
      },
    }),
};

export const updateTaskTool: ToolDef = {
  create: (deps) =>
    betaZodTool({
      name: "update_task",
      description:
        "Replace an active task's setup code, keeping its id, owner and task.state, and run the new setup now (it also runs on every restart, like any task). Optionally set some task.state keys first, e.g. { left: 5 } for 'stop after 5 more'. If the new setup fails, the task goes back to its previous code and state.",
      inputSchema: z.object({
        id: z.string(),
        code: z.string().describe("The complete new setup script; it replaces the old one entirely."),
        description: z.string().optional().describe("A new description for the task list, if what it does has changed."),
        state: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("task.state keys to set before the new setup runs; other keys keep their values."),
      }),
      run: async ({ id, code, description, state }) => {
        const { tasks, requester } = deps;
        const refused = taskRefusal(tasks, id, requester);
        if (refused) return refused;
        recordCode(deps, "update_task", `${id}: ${description ?? "new code"}`, code);
        const update = await tasks.update(id, { code, description, state }).catch((err) => errorMessage(err));
        if (typeof update === "string") return `Update FAILED before anything changed: ${update}`;
        if (!update) return `Task ${id} isn't running (it may be dormant in safe mode), so it wasn't changed.`;
        if (update.rolledBack)
          return `Update FAILED, so task ${id} keeps running its previous code and state.\n${formatResult(update.result)}`;
        if (!tasks.has(id)) return `Task ${id} was updated, ran its new setup and finished.`;
        return `Task ${id} updated and running, with its progress kept.${consoleNote(update.result)}`;
      },
    }),
};

export const cancelTaskTool: ToolDef = {
  create: ({ tasks, requester }) =>
    betaZodTool({
      name: "cancel_task",
      description: "Stop an active task by id and remove its listeners and timers.",
      inputSchema: z.object({ id: z.string() }),
      run: async ({ id }) => {
        const refused = taskRefusal(tasks, id, requester);
        if (refused) return refused;
        tasks.cancel(id);
        return `Task ${id} cancelled.`;
      },
    }),
};
