import { formatUsd } from "../ai/index.ts";
import type { CommandStatus } from "../db/index.ts";
import { commandCode, formatCode } from "../db/index.ts";
import { END_ICON } from "../util/outcome.ts";
import type { Builtin, BuiltinEnv, BuiltinReply } from "./types.ts";

/** Code longer than this is sent as a file instead of inline. */
const INLINE_CODE_LIMIT = 1800;
const HISTORY_LENGTH = 10;
const STATUS_ICON: Record<CommandStatus, string> = { running: "⏳", ...END_ICON };

/** A task id as typed after `code` (in quotes or backticks, if they're there). */
const TASK_REF = /^code\s+[`'"]?#?(t[a-z0-9]{4})[`'"]?$/i;

/** A code listing under a header, inline or as a file when it's long. */
function codeReply(header: string, fileName: string, body: string): BuiltinReply | string {
  if (body.length > INLINE_CODE_LIMIT) return { text: header, file: { name: fileName, content: body } };
  return `${header}\n\`\`\`js\n${body}\n\`\`\``;
}

/** The code task `id` runs now (or ran, if it has ended). */
function taskCode(id: string, { store }: BuiltinEnv): BuiltinReply | string {
  const task = store.getTask(id);
  if (!task) return `No task with id ${id}. See \`tasks\` for this server's.`;
  return codeReply(`Task \`${task.id}\` (${task.status}): ${task.description}`, `task-${task.id}.js`, task.code);
}

/** The code decree `ref` ran; the latest decree that ran code if none. */
function decreeCode(ref: string | undefined, { store, guildId }: BuiltinEnv): BuiltinReply | string {
  if (ref && !/^\d+$/.test(ref)) return `Nothing called "${ref}". Give a decree number (see \`history\`) or a task id (see \`tasks\`).`;

  const row = ref ? store.getCommand(Number(ref)) : store.recentCommands(50, guildId).find((r) => r.code !== "[]");
  if (!row) return "No such decree.";
  const snippets = commandCode(row);
  if (!snippets.length) return `Decree #${row.id} ran no code.`;
  return codeReply(`Decree #${row.id}: "${row.text}"`, `command-${row.id}.js`, formatCode(snippets));
}

export const decreeBuiltins: Builtin[] = [
  // A task's code is anyone's to read (the panel shows it to the court too); a decree's is the monarch's. The task form
  // comes first, so a task id never reaches the decree form.
  {
    usage: "code <task id>",
    about: "show the code a task runs",
    pattern: TASK_REF,
    run: (m, env) => taskCode(m[1]!.toLowerCase(), env),
  },
  {
    usage: "code [decree #]",
    about: "show the code a decree ran (default: the last one)",
    // One word only, so "code a game that..." still goes to Claude.
    pattern: /^code(?:\s+[`'"]?#?([\w-]+)[`'"]?)?$/i,
    monarchOnly: true,
    run: (m, env) => decreeCode(m[1]?.toLowerCase(), env),
  },
  {
    usage: "history",
    about: "the last 10 decrees and their cost",
    pattern: /^history$/i,
    monarchOnly: true,
    run: (_, { store, requester, guildId }) => {
      const rows = store.recentCommands(HISTORY_LENGTH, guildId);
      if (!rows.length) return "No decrees yet.";
      const costs = store.commandCosts(rows.map((r) => r.id));
      return rows
        .map((r) => {
          const cost = costs.get(r.id);
          const by = r.user_id && r.user_id !== requester.id ? ` (by <@${r.user_id}>)` : "";
          return `${STATUS_ICON[r.status]} #${r.id} <t:${Math.floor(r.at / 1000)}:R> ${r.text.slice(0, 80)}${by}${cost ? ` · ${formatUsd(cost)}` : ""}`;
        })
        .join("\n");
    },
  },
];
