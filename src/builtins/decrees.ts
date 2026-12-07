import { formatUsd } from "../ai/index.ts";
import type { CommandStatus } from "../db/index.ts";
import { commandCode, formatCode } from "../db/index.ts";
import type { Builtin } from "./types.ts";

/** Code longer than this is sent as a file instead of inline. */
const INLINE_CODE_LIMIT = 1800;
const HISTORY_LENGTH = 10;
const STATUS_ICON: Record<CommandStatus, string> = { ok: "✅", error: "❌", running: "⏳" };

export const decreeBuiltins: Builtin[] = [
  {
    words: ["code"],
    usage: "`code [decree #]`: show the code a decree ran (default: the latest)",
    pattern: /^code(?:\s+#?(\d+))?$/i,
    monarchOnly: true,
    run: (m, { store, guildId }) => {
      const row = m[1] ? store.getCommand(Number(m[1])) : store.recentCommands(50, guildId).find((r) => r.code !== "[]");
      if (!row) return "No such command.";
      const snippets = commandCode(row);
      if (!snippets.length) return `Command #${row.id} ran no code.`;
      const body = formatCode(snippets);
      const header = `Command #${row.id}: "${row.text}"`;
      if (body.length > INLINE_CODE_LIMIT) return { text: header, file: { name: `command-${row.id}.js`, content: body } };
      return `${header}\n\`\`\`js\n${body}\n\`\`\``;
    },
  },
  {
    words: ["history"],
    usage: "`history`: this server's last 10 decrees and their cost",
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
