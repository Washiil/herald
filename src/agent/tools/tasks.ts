import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { cancelTaskFor, ownerIdOf, taskPermission, taskRefusal } from "../../court/index.ts";
import { formatResult, type RunResult } from "../../runtime/sandbox.ts";
import { errorMessage } from "../../util/errors.ts";
import { inert, unescapeFenceTags } from "../../util/fence.ts";
import { ownerNote, quotedCode } from "../context.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

/** A setup run's console output, as a line to append to a tool's answer. */
function consoleNote(result: RunResult): string {
  return result.logs.length ? `\nConsole output:\n${result.logs.join("\n")}` : "";
}

export const createTaskTool: ToolDef = {
  create: (deps) =>
    betaZodTool({
      name: "create_task",
      description:
        "Save and start a persistent task. `code` is a setup script with `ctx`, `task` and `discord` in scope that registers behavior via task.on / task.command / task.every / task.at and keeps progress in task.state. It runs now and again on every restart. Returns the task id, or the error if setup failed (then nothing was saved as active).",
      inputSchema: z.object({
        description: z.string().describe("A short description shown in the task list, e.g. 'React 🔔 to Z's messages'."),
        code: z.string().describe("The setup script."),
      }),
      run: async ({ description, code: given }) => {
        const { ctx, tasks, commandId, requester, guildId, issuedBy } = deps;
        const code = unescapeFenceTags(given);
        recordCode(deps.store, deps.commandId, { tool: "create_task", description, code });
        const ownerId = ownerIdOf(requester);
        const { id, result } = await tasks.create({ description, code, commandId, ctx, ownerId, guildId, writtenByTask: issuedBy });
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
      description:
        "Read an active task's current setup code, state and last error: before changing it with update_task, or to build on it (the events its code sends and what their payloads hold, the state it exposes). Anyone may read any task; a courtier may change only their own.",
      inputSchema: z.object({ id: z.string() }),
      run: async ({ id }) => {
        const refused = taskRefusal(taskPermission(tasks, id, requester, "read"), id);
        if (refused) return refused;
        const row = store.getTask(id)!;
        // Its description, state and error come from code or a decree, so each stays on one line, and its code is fenced:
        // none can pass for Herald's own lines, as in the context.
        return [
          `Task ${id}: ${inert(row.description)}${ownerNote(row.owner_id)}`,
          `task.state: ${inert(row.state)}`,
          ...(row.last_error ? [`Last error: ${inert(row.last_error)}`] : []),
          ...(row.written_by_task
            ? [`It can't issue decrees (its ctx.decree throws): a decree task ${row.written_by_task} issued wrote its code.`]
            : []),
          `Setup code:\n${quotedCode(row.code, `task ${id}'s setup code`)}`,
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
      run: async ({ id, code: given, description, state }) => {
        const { tasks, requester } = deps;
        const code = unescapeFenceTags(given);
        const refused = taskRefusal(taskPermission(tasks, id, requester), id);
        if (refused) return refused;
        recordCode(deps.store, deps.commandId, { tool: "update_task", description: `${id}: ${description ?? "new code"}`, code });
        const change = { code, description, state, writtenByTask: deps.issuedBy };
        const update = await tasks.update(id, change).catch((err) => errorMessage(err));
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
      run: async ({ id }) => cancelTaskFor(tasks, id, requester) ?? `Task ${id} cancelled.`,
    }),
};
