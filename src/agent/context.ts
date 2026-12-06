import type { Guild, Message } from "discord.js";
import { isMonarch, type Requester } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import type { TaskSummary } from "../tasks.ts";
import { listOr } from "../util/text.ts";

const MAX_CHANNELS = 50;
const RECENT_COMMANDS = 5;

/** Where the decree was given and by whom. */
function whereLines(message: Message, guild: Guild | null, requester: Requester, blocked: Set<string>): string[] {
  const lines = [
    guild ? `Server: ${guild.name} (id ${guild.id})` : "Server: none (Herald isn't in a server it can act on)",
    message.inGuild()
      ? `Channel: #${message.channel.name} (id ${message.channel.id})`
      : `This command was sent by DM. ctx.channel and ctx.message are the DM with the requester (id ${message.channel.id}); ctx.guild is the server above.`,
    isMonarch(requester)
      ? `Requested by: the monarch, ${requester.name} (id ${requester.id})`
      : `Requested by: ${requester.name} (id ${requester.id}), a COURTIER, not the monarch. Courtier limits apply.`,
    `Now: ${new Date().toISOString()}`,
  ];
  if (!guild) return lines;
  const channels = guild.channels.cache
    .filter((c) => c.isTextBased() && !c.isThread() && !blocked.has(c.id) && !(c.parentId && blocked.has(c.parentId)))
    .sort((a, b) => ("position" in a && "position" in b ? a.position - b.position : 0))
    .first(MAX_CHANNELS);
  lines.push(`Server text channels: ${channels.map((c) => `#${c.name} = ${c.id}`).join(", ")}`);
  if (blocked.size) {
    const name = (id: string) => guild.channels.cache.get(id)?.name;
    lines.push(`Blocked channels (off-limits): ${[...blocked].map((id) => (name(id) ? `#${name(id)} = ${id}` : id)).join(", ")}`);
  }
  return lines;
}

/** Users, roles, channels and the message the decree mentions or replies to. */
function mentionLines(message: Message): string[] {
  const lines: string[] = [];
  const botId = message.client.user.id;
  const users = message.mentions.users.filter((u) => u.id !== botId);
  if (users.size) lines.push(`Mentioned users: ${users.map((u) => `@${u.username} = ${u.id}`).join(", ")}`);
  if (message.mentions.roles.size) lines.push(`Mentioned roles: ${message.mentions.roles.map((r) => `@${r.name} = ${r.id}`).join(", ")}`);
  if (message.mentions.channels.size) lines.push(`Mentioned channels: ${message.mentions.channels.map((c) => `${c} = ${c.id}`).join(", ")}`);
  if (message.reference?.messageId) lines.push(`The command replies to message id ${message.reference.messageId}.`);
  return lines;
}

/** Herald's own state: tasks, orders, the court and what generated code has stored. */
function stateLines(store: Store, activeTasks: TaskSummary[]): string[] {
  const task = (t: TaskSummary) => {
    const owner = store.getTask(t.id)?.owner_id;
    return `- ${t.id}: ${t.description}${owner ? ` (courtier ${owner}'s)` : ""}`;
  };
  return [
    activeTasks.length ? `Active tasks:\n${activeTasks.map(task).join("\n")}` : "Active tasks: none",
    `Saved orders: ${listOr(store.orders().map((o) => `${o.name} (${o.description})`), "none", "; ")}`,
    `Court: ${listOr(store.courtiers().map((c) => `${c.name} = ${c.user_id}`), "empty")}`,
    `Your x_ tables: ${listOr(store.customTables(), "none")}`,
    `kv keys: ${listOr(store.kvKeys(), "none")}`,
  ];
}

/** The decrees before this one, oldest first. */
function recentLines(store: Store): string[] {
  const recent = store.recentCommands(RECENT_COMMANDS + 1).slice(1).reverse(); // skip the current command
  if (!recent.length) return [];
  const line = (c: (typeof recent)[number]) => `- #${c.id} "${c.text}" -> ${c.status}${c.outcome ? `: ${c.outcome.slice(0, 200)}` : ""}`;
  return [`Recent commands (oldest first):\n${recent.map(line).join("\n")}`];
}

/** Summarizes the situation for the model: where it is, who was mentioned, and what's been happening. */
export function describeContext(message: Message, guild: Guild | null, store: Store, activeTasks: TaskSummary[], requester: Requester): string {
  return [...whereLines(message, guild, requester, store.blockedChannelIds()), ...mentionLines(message), ...stateLines(store, activeTasks), ...recentLines(store)].join("\n");
}
