import type { GuildMember } from "discord.js";
import type { Requester } from "./court.ts";
import type { Store } from "./db.ts";
import { formatUsd } from "./pricing.ts";
import type { TaskManager } from "./tasks.ts";

export interface BuiltinReply {
  text: string;
  /** Long output is sent as a file attachment with this name instead of inline. */
  file?: { name: string; content: string };
}

export interface BuiltinEnv {
  store: Store;
  tasks: TaskManager;
  requester: Requester;
  /** Fuzzy member lookup in the server Herald acts on. */
  findMember: (query: string) => Promise<GuildMember[]>;
}

const HELP = `**Herald** obeys plain-English decrees from the monarch and the court.

**Giving decrees**
- In a server: \`@herald <decree>\`. You'll see ⏳, then ✅ when it's done or ❌ if it failed (I'll DM you why).
- In a DM with me: just type the decree, no @ needed. I act on the server and reply here only if something fails.
- Orders are saved decrees anyone in the court can cast by name, like \`@herald summary\` or \`@herald summary 6 hours\`. The monarch makes them in plain English: "@herald make an order called summary that summarizes the last 3 hours".
- Courtiers may give decrees too, but only mild ones: posting, replying, reacting, reading, summarizing, nicknames, timeouts and voice (mute, deafen, move). Kicking, banning, deleting, roles, the server itself, Herald's own name and anything aimed at the monarch stay with the monarch.

**Built-in commands** (no AI; in a server they're answered by DM)
- \`help\`: this message (also \`commands\` or \`?\`)
- \`tasks\`: list active tasks
- \`stop <task id>\`: cancel a task (courtiers: only their own) · \`stop all\` 👑
- \`court\`: list the courtiers · \`add <name> to the court\` 👑 · \`remove <name> from the court\` 👑
- \`orders\`: list saved orders · \`forget order <name>\` 👑
- \`code [decree #]\` 👑: show the code a decree ran (default: the latest)
- \`history\` 👑: the last 10 decrees
- \`cost\` 👑: estimated Claude spend

👑 = monarch only. Anything else is a decree.`;

const MONARCH_ONLY = "Only the monarch may do that.";

/** Handles commands that bypass the AI. Returns null if `command` is a decree for the AI. */
export async function handleBuiltin(command: string, env: BuiltinEnv): Promise<BuiltinReply | null> {
  const { store, tasks, requester } = env;
  const isMonarch = requester.role === "monarch";
  const c = command.trim();
  let m: RegExpMatchArray | null;

  if (/^(help|commands|\?)$/i.test(c)) return { text: HELP };

  if (/^tasks$/i.test(c)) {
    const owner = (id: string) => {
      const ownerId = tasks.ownerOf(id);
      return ownerId ? ` (by <@${ownerId}>)` : "";
    };
    const lines = [
      ...tasks.list().map((t) => `\`${t.id}\` ${t.description}${owner(t.id)}`),
      ...tasks.dormant().map((t) => `\`${t.id}\` ${t.description}${owner(t.id)} *(not running: safe mode)*`),
    ];
    return { text: lines.length ? `**Active tasks**\n${lines.join("\n")}` : "No tasks are active." };
  }

  if ((m = c.match(/^stop\s+(all|t[a-z0-9]{4})$/i))) {
    const target = m[1]!.toLowerCase();
    if (target === "all") return { text: isMonarch ? `Cancelled ${tasks.cancelAll()} task(s).` : MONARCH_ONLY };
    const owner = tasks.ownerOf(target);
    if (owner === undefined) return { text: `No active task \`${target}\`.` };
    if (!isMonarch && owner !== requester.id) return { text: "That task isn't yours to stop." };
    tasks.cancel(target);
    return { text: `Task \`${target}\` cancelled.` };
  }

  if (/^(the\s+)?court$/i.test(c)) {
    const list = store.courtiers();
    return { text: list.length ? `**The court**\n${list.map((r) => `<@${r.user_id}> (${r.name})`).join("\n")}` : "The court is empty." };
  }

  if ((m = c.match(/^add\s+(.+?)\s+(?:to|into)\s+(?:the\s+)?court$/i))) {
    if (!isMonarch) return { text: MONARCH_ONLY };
    const target = await resolveMember(m[1]!, env);
    if (typeof target === "string") return { text: target };
    if (target.user.bot) return { text: "Bots cannot join the court." };
    if (target.id === requester.id) return { text: "You are the monarch; the court serves you." };
    const already = store.isCourtier(target.id);
    store.addCourtier(target.id, target.displayName);
    return { text: already ? `${target.displayName} is already in the court.` : `${target.displayName} (<@${target.id}>) joins the court.` };
  }

  if ((m = c.match(/^remove\s+(.+?)\s+from\s+(?:the\s+)?court$/i))) {
    if (!isMonarch) return { text: MONARCH_ONLY };
    const query = m[1]!.trim().replace(/^@/, "");
    const byName = store.courtiers().filter((r) => r.name.toLowerCase() === query.toLowerCase());
    let id: string;
    let name: string;
    if (byName.length === 1) {
      id = byName[0]!.user_id;
      name = byName[0]!.name;
    } else {
      const target = await resolveMember(query, env);
      if (typeof target === "string") return { text: target };
      id = target.id;
      name = target.displayName;
    }
    if (!store.removeCourtier(id)) return { text: `${name} isn't in the court.` };
    const cancelled = tasks.cancelOwnedBy(id);
    return { text: `${name} has been removed from the court.${cancelled ? ` Cancelled ${cancelled} of their task(s).` : ""}` };
  }

  if (/^orders$/i.test(c)) {
    const list = store.orders();
    if (!list.length) return { text: 'No orders yet. The monarch can make one: "make an order called summary that summarizes the last 3 hours".' };
    return { text: `**Orders**\n${list.map((o) => `\`${o.name}\` ${o.description}${o.uses ? ` · cast ${o.uses}×` : ""}`).join("\n")}` };
  }

  if ((m = c.match(/^(?:forget|delete|remove)\s+(?:the\s+)?order\s+(\S+)$/i))) {
    if (!isMonarch) return { text: MONARCH_ONLY };
    const name = m[1]!.toLowerCase();
    return { text: store.deleteOrder(name) ? `Order \`${name}\` forgotten.` : `No order called \`${name}\`.` };
  }

  if ((m = c.match(/^code(?:\s+#?(\d+))?$/i))) {
    if (!isMonarch) return { text: MONARCH_ONLY };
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
    if (!isMonarch) return { text: MONARCH_ONLY };
    const rows = store.recentCommands(10);
    if (!rows.length) return { text: "No decrees yet." };
    const icon = { ok: "✅", error: "❌", running: "⏳" } as const;
    const costs = store.commandCosts(rows.map((r) => r.id));
    return {
      text: rows
        .map((r) => {
          const cost = costs.get(r.id);
          const by = r.user_id && r.user_id !== requester.id ? ` (by <@${r.user_id}>)` : "";
          return `${icon[r.status]} #${r.id} <t:${Math.floor(r.at / 1000)}:R> ${r.text.slice(0, 80)}${by}${cost ? ` · ${formatUsd(cost)}` : ""}`;
        })
        .join("\n"),
    };
  }

  if (/^(cost|costs|spend)$/i.test(c)) return { text: isMonarch ? costReport(store) : MONARCH_ONLY };

  return null;
}

/** Resolves a mention, id or name to one member, or explains why it couldn't. */
async function resolveMember(query: string, env: BuiltinEnv): Promise<GuildMember | string> {
  const q = query.trim().replace(/^@/, "");
  const candidates = await env.findMember(q);
  if (!candidates.length) return `I can't find anyone called "${q}".`;
  if (candidates.length === 1) return candidates[0]!;
  const lower = q.toLowerCase();
  const exact = candidates.filter((m) =>
    [m.user.username, m.user.globalName, m.nickname, m.displayName].some((n) => n?.toLowerCase() === lower),
  );
  if (exact.length === 1) return exact[0]!;
  const options = candidates.slice(0, 3).map((m) => `${m.displayName} (@${m.user.username})`);
  return `"${q}" could be ${options.join(", ")}. Mention them or use their exact username.`;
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
