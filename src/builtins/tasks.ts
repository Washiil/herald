import { isMonarch, taskRefusal } from "../court/index.ts";
import type { TaskSummary } from "../runtime/tasks/index.ts";
import { type Builtin, MONARCH_ONLY } from "./types.ts";

/** A task's line in the list: " (by <@owner>)" marks a courtier's. */
function taskLine(t: TaskSummary): string {
  return `\`${t.id}\` ${t.description}${t.ownerId ? ` (by <@${t.ownerId}>)` : ""}`;
}

export const taskBuiltins: Builtin[] = [
  {
    words: ["tasks"],
    usage: "`tasks`: list this server's active tasks",
    pattern: /^tasks$/i,
    run: (_, { tasks, guildId }) => {
      const lines = [
        ...tasks.list(guildId).map(taskLine),
        ...tasks.dormant(guildId).map((t) => `${taskLine(t)} *(not running: safe mode)*`),
      ];
      return lines.length ? `**Active tasks**\n${lines.join("\n")}` : "No tasks are active.";
    },
  },
  {
    words: ["stop"],
    usage: "`stop <task id>`: cancel a task (courtiers: only their own) · `stop all`: cancel every task in this server 👑",
    pattern: /^stop\s+(all|t[a-z0-9]{4})$/i,
    run: (m, { tasks, requester, guildId }) => {
      const target = m[1]!.toLowerCase();
      if (target === "all") return isMonarch(requester) ? `Cancelled ${tasks.cancelAll(guildId)} task(s) in this server.` : MONARCH_ONLY;
      const refused = taskRefusal(tasks, target, requester);
      if (refused) return refused;
      tasks.cancel(target);
      return `Task \`${target}\` cancelled.`;
    },
  },
];
