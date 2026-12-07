import { formatUsd } from "../ai/pricing.ts";
import { decreeSnippets, formatSnippets } from "../db/code-log.ts";
import type { CommandStatus } from "../db/index.ts";
import type { Builtin } from "./types.ts";

/** Code longer than this is sent as a file instead of inline. */
const INLINE_CODE_LIMIT = 1800;
const HISTORY_LENGTH = 10;
const STATUS_ICON: Record<CommandStatus, string> = { ok: "✅", error: "❌", running: "⏳" };

export const decreeBuiltins: Builtin[] = [
  {
    pattern: /^code(?:\s+#?(\d+))?$/i,
    monarchOnly: true,
    run: (m, { store }) => {
      const row = m[1] ? store.getCommand(Number(m[1])) : store.recentCommands(50).find((r) => r.code !== "[]");
      if (!row) return "No such command.";
      const snippets = decreeSnippets(row);
      if (!snippets.length) return `Command #${row.id} ran no code.`;
      const body = formatSnippets(snippets);
      const header = `Command #${row.id}: "${row.text}"`;
      if (body.length > INLINE_CODE_LIMIT) return { text: header, file: { name: `command-${row.id}.js`, content: body } };
      return `${header}\n\`\`\`js\n${body}\n\`\`\``;
    },
  },
  {
    pattern: /^history$/i,
    monarchOnly: true,
    run: (_, { store, requester }) => {
      const rows = store.recentCommands(HISTORY_LENGTH);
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
