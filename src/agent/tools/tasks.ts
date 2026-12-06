import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { cancelPermission, isCourtier } from "../../court/index.ts";
import { formatResult } from "../../sandbox.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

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
        return `Task ${id} is active.${result.logs.length ? `\nConsole output:\n${result.logs.join("\n")}` : ""}`;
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
        const permission = cancelPermission(tasks, id, requester);
        if (permission === "missing") return `No active task with id ${id}.`;
        if (permission === "not-yours") return `Task ${id} belongs to someone else; a courtier may only cancel their own tasks.`;
        tasks.cancel(id);
        return `Task ${id} cancelled.`;
      },
    }),
};
