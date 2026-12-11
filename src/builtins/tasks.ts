import { cancelTaskFor } from "../court/index.ts";
import type { TaskRow } from "../db/index.ts";
import { relTime } from "../discord/messages.ts";
import type { TaskSummary } from "../runtime/tasks/index.ts";
import { clip } from "../util/text.ts";
import { DAY_MS } from "../util/time.ts";
import { type Builtin, TASK_ID } from "./types.ts";

/** Tasks that ended this recently are listed under the active ones. */
const ENDED_WINDOW_MS = DAY_MS;
const ERROR_LENGTH = 120;
/** How much of a task's description its line shows, on one line. */
const DESCRIPTION_LENGTH = 120;

/** A task's id and description, with "by <@owner>" marking a courtier's. */
function taskName(t: { id: string; description: string; ownerId: string | null }): string {
  return `\`${t.id}\` ${clip(t.description, DESCRIPTION_LENGTH)}${t.ownerId ? ` · by <@${t.ownerId}>` : ""}`;
}

/**
 * An active task's line: the commands it answers (task.command), when it was made, how often and how lately it ran, and
 * whether it's failing.
 */
function activeLine(t: TaskSummary, row: TaskRow | null, note = ""): string {
  const parts = [taskName(t) + note];
  if (t.commands?.length) parts.push(`answers ${t.commands.map((c) => `\`${c}\``).join(", ")}`);
  if (row)
    parts.push(
      `made ${relTime(row.created_at)}`,
      row.last_run_at ? `ran ${row.runs}×, last ${relTime(row.last_run_at)}` : "hasn't run yet",
    );
  // Failing only while its latest run threw: last_error outlives a success, the count doesn't.
  if (t.failures && row?.last_error) parts.push(`⚠️ failed ${t.failures}× in a row: ${clip(row.last_error, ERROR_LENGTH)}`);
  return parts.join(" · ");
}

/** A task that finished or was shut off by errors, and when. */
function endedLine(row: TaskRow): string {
  const name = taskName({ id: row.id, description: row.description, ownerId: row.owner_id });
  const when = relTime(row.ended_at!);
  if (row.status === "done") return `✅ ${name} · finished ${when}`;
  return `❌ ${name} · stopped ${when}: ${clip(row.last_error ?? "an error", ERROR_LENGTH)}`;
}

export const taskBuiltins: Builtin[] = [
  {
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
    usage: "stop <task id>",
    about: "cancel a task (a courtier: only their own)",
    pattern: new RegExp(`^stop\\s+${TASK_ID}$`, "i"),
    run: (m, { tasks, store, requester }) => {
      const target = m[1]!.toLowerCase();
      // No task ever had that id: a word that only looks like one ("stop tests"), so a decree.
      if (!store.getTask(target)) return null;
      return cancelTaskFor(tasks, target, requester) ?? `Task \`${target}\` cancelled.`;
    },
  },
  {
    usage: "stop all",
    about: "cancel every task here",
    pattern: /^stop\s+all$/i,
    monarchOnly: true,
    run: (_, { tasks, guildId }) => `Cancelled ${tasks.cancelAll(guildId)} task(s) in this server.`,
  },
];
