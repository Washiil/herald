import { isMonarch, taskPermission } from "../court/index.ts";
import type { TaskManager } from "../runtime/tasks/manager.ts";
import { type Builtin, MONARCH_ONLY } from "./types.ts";

/** " (by <@owner>)" for a courtier's task, "" for the monarch's. */
function ownerSuffix(tasks: TaskManager, id: string): string {
  const ownerId = tasks.ownerOf(id);
  return ownerId ? ` (by <@${ownerId}>)` : "";
}

export const taskBuiltins: Builtin[] = [
  {
    pattern: /^tasks$/i,
    run: (_, { tasks }) => {
      const lines = [
        ...tasks.list().map((t) => `\`${t.id}\` ${t.description}${ownerSuffix(tasks, t.id)}`),
        ...tasks.dormant().map((t) => `\`${t.id}\` ${t.description}${ownerSuffix(tasks, t.id)} *(not running: safe mode)*`),
      ];
      return lines.length ? `**Active tasks**\n${lines.join("\n")}` : "No tasks are active.";
    },
  },
  {
    pattern: /^stop\s+(all|t[a-z0-9]{4})$/i,
    run: (m, { tasks, requester }) => {
      const target = m[1]!.toLowerCase();
      if (target === "all") return isMonarch(requester) ? `Cancelled ${tasks.cancelAll()} task(s).` : MONARCH_ONLY;
      const permission = taskPermission(tasks, target, requester);
      if (permission === "missing") return `No active task \`${target}\`.`;
      if (permission === "not-yours") return "That task isn't yours to stop.";
      tasks.cancel(target);
      return `Task \`${target}\` cancelled.`;
    },
  },
];
