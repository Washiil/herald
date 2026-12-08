import { taskRefusal } from "../court/index.ts";
import type { TaskRow } from "../db/index.ts";
import { isFailing, type TaskSummary } from "../runtime/tasks/index.ts";
import { clip } from "../util/text.ts";
import { DAY_MS } from "../util/time.ts";
import type { Builtin } from "./types.ts";

/** Tasks that ended this recently are listed under the active ones. */
const ENDED_WINDOW_MS = DAY_MS;
const ERROR_LENGTH = 120;

/** A Discord timestamp that reads "3 minutes ago". */
const ago = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

/** A task's id and description, with "by <@owner>" marking a courtier's. */
function taskName(t: { id: string; description: string; ownerId: string | null }): string {
  return `\`${t.id}\` ${t.description}${t.ownerId ? ` · by <@${t.ownerId}>` : ""}`;
}

/** An active task's line: when it was made, how often and how lately it ran, and whether it's failing. */
function activeLine(t: TaskSummary, row: TaskRow | null, note = ""): string {
  const parts = [taskName(t) + note];
  if (row) parts.push(`made ${ago(row.created_at)}`, row.last_run_at ? `ran ${row.runs}×, last ${ago(row.last_run_at)}` : "hasn't run yet");
  if (isFailing(t) && row?.last_error) parts.push(`⚠️ failed ${t.failures}× in a row: ${clip(row.last_error, ERROR_LENGTH)}`);
  return parts.join(" · ");
}

/** A task that finished or was shut off by errors, and when. */
function endedLine(row: TaskRow): string {
  const name = taskName({ id: row.id, description: row.description, ownerId: row.owner_id });
  const when = ago(row.ended_at!);
  if (row.status === "done") return `✅ ${name} · finished ${when}`;
  return `❌ ${name} · stopped ${when}: ${clip(row.last_error ?? "an error", ERROR_LENGTH)}`;
}

export const taskBuiltins: Builtin[] = [
  {
    words: ["tasks"],
    usage: "tasks",
    about: "active tasks, and those ended in the last day",
    pattern: /^tasks$/i,
    run: (_, { tasks, store, guildId }) => {
      const active = [
        ...tasks.list(guildId).map((t) => activeLine(t, store.getTask(t.id))),
        ...tasks.dormant(guildId).map((t) => activeLine(t, store.getTask(t.id), " *(not running: safe mode)*")),
      ];
      const ended = store.endedTasks(Date.now() - ENDED_WINDOW_MS, guildId).map(endedLine);
      const sections = [
        active.length ? `**Active tasks**\n${active.join("\n")}` : "No tasks are active.",
        ...(ended.length ? [`**Ended in the last day**\n${ended.join("\n")}`] : []),
      ];
      return sections.join("\n\n");
    },
  },
  {
    words: ["stop"],
    usage: "stop <task id>",
    about: "cancel a task",
    pattern: /^stop\s+(t[a-z0-9]{4})$/i,
    run: (m, { tasks, requester }) => {
      const target = m[1]!.toLowerCase();
      const refused = taskRefusal(tasks, target, requester);
      if (refused) return refused;
      tasks.cancel(target);
      return `Task \`${target}\` cancelled.`;
    },
  },
  {
    words: ["stop"],
    usage: "stop all",
    about: "cancel every task here",
    pattern: /^stop\s+all$/i,
    monarchOnly: true,
    run: (_, { tasks, guildId }) => `Cancelled ${tasks.cancelAll(guildId)} task(s) in this server.`,
  },
];
