import type { Store } from "./db.ts";
import { formatUsd } from "./pricing.ts";
import type { TaskManager } from "./tasks.ts";

export interface BuiltinReply {
  text: string;
  /** Long output is sent as a file attachment with this name instead of inline. */
  file?: { name: string; content: string };
}

const HELP = `**Herald** obeys the monarch's plain-English decrees.

**Giving decrees**
- In a server: \`@herald <decree>\`. You'll see ⏳, then ✅ when it's done or ❌ if it failed (I'll DM you why).
- In this DM: just type the decree, no @ needed. I act on your server and reply here only if something fails.

**Built-in commands** (no AI; in a server they're answered by DM)
- \`help\`: this message (also \`commands\` or \`?\`)
- \`tasks\`: list active tasks
- \`stop <task id>\` or \`stop all\`: cancel tasks
- \`code [command #]\`: show the code a decree ran (default: the latest)
- \`history\`: the last 10 decrees
- \`cost\`: estimated Claude spend

Anything else is a decree.`;

/** Handles commands that bypass the AI. Returns null if `command` is a decree for the AI. */
export function handleBuiltin(command: string, store: Store, tasks: TaskManager): BuiltinReply | null {
  const c = command.trim();
  let m: RegExpMatchArray | null;

  if (/^(help|commands|\?)$/i.test(c)) return { text: HELP };

  if (/^tasks$/i.test(c)) {
    const lines = [
      ...tasks.list().map((t) => `\`${t.id}\` ${t.description}`),
      ...tasks.dormant().map((t) => `\`${t.id}\` ${t.description} *(not running: safe mode)*`),
    ];
    return { text: lines.length ? `**Active tasks**\n${lines.join("\n")}` : "No tasks are active, my liege." };
  }

  if ((m = c.match(/^stop\s+(all|t[a-z0-9]{4})$/i))) {
    const target = m[1]!.toLowerCase();
    if (target === "all") return { text: `Cancelled ${tasks.cancelAll()} task(s).` };
    return { text: tasks.cancel(target) ? `Task \`${target}\` cancelled.` : `No active task \`${target}\`.` };
  }

  if ((m = c.match(/^code(?:\s+#?(\d+))?$/i))) {
    const row = m[1] ? store.getCommand(Number(m[1])) : store.recentCommands(50).find((r) => r.code !== "[]");
    if (!row) return { text: "No such command." };
    const snippets = JSON.parse(row.code) as { tool: string; description: string; code: string }[];
    if (!snippets.length) return { text: `Command #${row.id} ran no code.` };
    const body = snippets.map((s, i) => `// ${i + 1}. ${s.tool}: ${s.description}\n${s.code}`).join("\n\n");
    const header = `Command #${row.id}: "${row.text}"`;
    if (body.length > 1800) return { text: header, file: { name: `command-${row.id}.js`, content: body } };
    return { text: `${header}\n\`\`\`js\n${body}\n\`\`\`` };
  }

  if (/^history$/i.test(c)) {
    const rows = store.recentCommands(10);
    if (!rows.length) return { text: "No decrees yet." };
    const icon = { ok: "✅", error: "❌", running: "⏳" } as const;
    const costs = store.commandCosts(rows.map((r) => r.id));
    return {
      text: rows
        .map((r) => {
          const cost = costs.get(r.id);
          return `${icon[r.status]} #${r.id} <t:${Math.floor(r.at / 1000)}:R> ${r.text.slice(0, 80)}${cost ? ` · ${formatUsd(cost)}` : ""}`;
        })
        .join("\n"),
    };
  }

  if (/^(cost|costs|spend)$/i.test(c)) return { text: costReport(store) };

  return null;
}

function costReport(store: Store, now = new Date()): string {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const line = (label: string, since: number) => {
    const t = store.usageSince(since);
    return `${label}: **${formatUsd(t.cost)}** (${t.calls} calls, ${Math.round(t.input / 1000)}k in / ${Math.round(t.output / 1000)}k out)`;
  };
  const lines = [
    "**Claude spend** (estimated from token counts)",
    line("Today", +midnight),
    line("Last 7 days", +now - 7 * 86_400_000),
    line("All time", 0),
  ];
  const commands = store.topCommands(5);
  if (commands.length) lines.push("", "**Priciest decrees**", ...commands.map((c) => `#${c.id} ${formatUsd(c.cost)} · ${c.text.slice(0, 60)}`));
  const tasks = store.topTasks(5);
  if (tasks.length)
    lines.push("", "**Priciest tasks** (their ctx.ai calls)", ...tasks.map((t) => `\`${t.id}\` ${formatUsd(t.cost)} over ${t.calls} calls · ${t.description.slice(0, 60)}`));
  return lines.join("\n");
}
