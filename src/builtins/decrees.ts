import { formatUsd } from "../ai/index.ts";
import type { CommandRow, CommandStatus, Store } from "../db/index.ts";
import { commandCode, formatCode } from "../db/index.ts";
import { relTime } from "../discord/messages.ts";
import { END_ICON } from "../util/outcome.ts";
import { clip } from "../util/text.ts";
import { type Builtin, type BuiltinEnv, type BuiltinReply, TASK_ID } from "./types.ts";

/** A reply longer than this (its header and code together) sends the code as a file instead, under Discord's 2000. */
const INLINE_CODE_LIMIT = 1800;
/** How much of a decree's text or a task's description heads its code, on one line. */
const HEADER_TEXT = 200;
const HISTORY_LENGTH = 10;
/** How much of each decree's text a line of `history` shows. */
const HISTORY_TEXT = 80;
/** How many of the latest decrees bare `code` looks through for one that ran code. */
const LATEST_WITH_CODE = 50;
const STATUS_ICON: Record<CommandStatus, string> = { running: "⏳", ...END_ICON };

/** A code listing under a header, inline or, when the two together are long, as a file. */
function codeReply(header: string, fileName: string, body: string): BuiltinReply | string {
  const inline = `${header}\n\`\`\`js\n${body}\n\`\`\``;
  if (inline.length > INLINE_CODE_LIMIT) return { text: header, file: { name: fileName, content: body } };
  return inline;
}

/** The code task `id` runs now (or ran, if it has ended); null if no task ever had that id, so "code toast" is a decree. */
function taskCode(id: string, { store }: BuiltinEnv): BuiltinReply | string | null {
  const task = store.getTask(id);
  if (!task) return null;
  return codeReply(`Task \`${task.id}\` (${task.status}): ${clip(task.description, HEADER_TEXT)}`, `task-${task.id}.js`, task.code);
}

/** The latest decree in server `guildId` that ran code, or why there's none to show. */
function latestWithCode(store: Store, guildId: string | undefined): CommandRow | string {
  const recent = store.recentCommands(LATEST_WITH_CODE, guildId);
  const latest = recent.find((r) => commandCode(r).length);
  if (latest) return latest;
  return recent.length < LATEST_WITH_CODE
    ? "No decree here has run code yet."
    : `None of the last ${LATEST_WITH_CODE} decrees here ran code.`;
}

/** The code decree `ref` ran, if it was given in this server; else the latest decree here that ran code. */
function decreeCode(ref: string | undefined, { store, guildId }: BuiltinEnv): BuiltinReply | string {
  const row = ref ? store.getCommand(Number(ref)) : latestWithCode(store, guildId);
  if (typeof row === "string") return row;
  // Decree history is per server (as `history` lists it), so another server's decree isn't found from here.
  if (!row || (guildId && row.guild_id !== guildId)) return "No such decree.";
  const snippets = commandCode(row);
  if (!snippets.length) return `Decree #${row.id} ran no code.`;
  return codeReply(`Decree #${row.id}: "${clip(row.text, HEADER_TEXT)}"`, `command-${row.id}.js`, formatCode(snippets));
}

export const decreeBuiltins: Builtin[] = [
  // A task's code is anyone's to read (the panel shows it to the court too); a decree's is the monarch's. The task form
  // comes first, so a task id never reaches the decree form.
  {
    usage: "code <task id>",
    about: "show the code a task runs",
    pattern: new RegExp(`^code\\s+${TASK_ID}$`, "i"),
    run: (m, env) => taskCode(m[1]!.toLowerCase(), env),
  },
  {
    usage: "code [decree #]",
    about: "show the code a decree ran (default: the last one)",
    // A decree's number or nothing, so "code snake" and "code a game that..." still go to Claude.
    pattern: /^code(?:\s+[`'"]?#?(\d+)[`'"]?)?$/i,
    monarchOnly: true,
    run: (m, env) => decreeCode(m[1], env),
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
          return `${STATUS_ICON[r.status]} #${r.id} ${relTime(r.at)} ${clip(r.text, HISTORY_TEXT)}${by}${cost ? ` · ${formatUsd(cost)}` : ""}`;
        })
        .join("\n");
    },
  },
];
