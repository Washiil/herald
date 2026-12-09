import { formatUsd } from "../ai/index.ts";
import type { CommandStatus } from "../db/index.ts";
import { commandCode, formatCode } from "../db/index.ts";
import { END_ICON } from "../util/outcome.ts";
import type { Builtin, BuiltinEnv, BuiltinReply } from "./types.ts";

/** Code longer than this is sent as a file instead of inline. */
const INLINE_CODE_LIMIT = 1800;
const HISTORY_LENGTH = 10;
const STATUS_ICON: Record<CommandStatus, string> = { running: "⏳", ...END_ICON };

const TASK_ID = /^t[a-z0-9]{4}$/;

/** A code listing under a header, inline or as a file when it's long. */
function codeReply(header: string, fileName: string, body: string): BuiltinReply | string {
  if (body.length > INLINE_CODE_LIMIT) return { text: header, file: { name: fileName, content: body } };
  return `${header}\n\`\`\`js\n${body}\n\`\`\``;
}

/** The code behind `ref`: a decree number, a task id or an order name; the latest decree that ran code if none. */
function codeFor(ref: string | undefined, { store, guildId }: BuiltinEnv): BuiltinReply | string {
  const task = ref && TASK_ID.test(ref) ? store.getTask(ref) : null;
  if (task) return codeReply(`Task \`${task.id}\` (${task.status}): ${task.description}`, `task-${task.id}.js`, task.code);
  const order = ref && !/^\d+$/.test(ref) ? store.getOrder(ref) : null;
  if (order) return codeReply(`Order \`${order.name}\`: ${order.description}`, `order-${order.name}.js`, order.code);
  if (ref && !/^\d+$/.test(ref))
    return `Nothing called "${ref}". Give a decree number (see \`history\`), a task id (see \`tasks\`) or an order name (see \`orders\`).`;

  const row = ref ? store.getCommand(Number(ref)) : store.recentCommands(50, guildId).find((r) => r.code !== "[]");
  if (!row) return "No such decree.";
  const snippets = commandCode(row);
  if (!snippets.length) return `Decree #${row.id} ran no code.`;
  return codeReply(`Decree #${row.id}: "${row.text}"`, `command-${row.id}.js`, formatCode(snippets));
}

export const decreeBuiltins: Builtin[] = [
  {
    words: ["code"],
    usage: "code [decree # | task id | order]",
    about: "show the code behind it (default: the last decree)",
    // One word only, so "code a game that..." still goes to Claude.
    pattern: /^code(?:\s+[`'"]?#?([\w-]+)[`'"]?)?$/i,
    monarchOnly: true,
    run: (m, env) => codeFor(m[1]?.toLowerCase(), env),
  },
  {
    words: ["history"],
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
