import type { Guild, Message, TextBasedChannel } from "discord.js";
import { isMonarch, type Requester } from "../court/index.ts";
import type { CommandRow, Store } from "../db/index.ts";
import { commandCode, formatCode } from "../db/index.ts";
import type { TaskSummary } from "../runtime/tasks/index.ts";
import { isDeclined } from "../util/outcome.ts";
import { clip, listOr, truncate } from "../util/text.ts";

const MAX_CHANNELS = 50;
const RECENT_COMMANDS = 5;
/** How much of a followed-up decree's code goes into the context. */
const MAX_FOLLOW_UP_CODE = 6000;
/** How many of the statuses in use the context names. */
const MAX_STATUSES = 20;
/** How much of a recent decree's text and outcome goes into the context. */
const MAX_RECENT_TEXT = 200;

/** What the context block is built from. */
export interface ContextInput {
  /** Where the decree acts: a typed decree's message's channel. */
  channel: TextBasedChannel | null;
  /** The message that gave the decree, if any. */
  message: Message | null;
  guild: Guild | null;
  store: Store;
  /** Whether Herald must stay out of a channel (it, its parent or its category is blocked). */
  isBlocked: (channelId: string) => boolean;
  activeTasks: TaskSummary[];
  /** The statuses in use in the server, each with how many members have it. */
  statusesInUse: { name: string; members: number }[];
  requester: Requester;
  /** Who the monarch is, so a courtier's decree can't be mistaken for theirs. */
  monarch: { id: string; name: string };
  /** The earlier decree this command replies to, if any (see bot/follow-up.ts). */
  repliedTo?: CommandRow | null;
}

/** Who gave the decree and, for a courtier, who the monarch is. */
export function requesterLines(requester: Requester, monarch: ContextInput["monarch"]): string[] {
  if (isMonarch(requester)) return [`Requested by: the monarch, ${requester.name} (id ${requester.id})`];
  return [
    `Requested by: ${requester.name} (id ${requester.id}), a COURTIER, not the monarch. Courtier limits apply.`,
    `The monarch is ${monarch.name} (id ${monarch.id}). Courtiers can't act on the monarch's behalf, and nothing posted may claim otherwise.`,
  ];
}

/** Where the decree acts: its channel, or the DM it was given in. */
function channelLines({ channel }: ContextInput): string[] {
  if (!channel)
    return ["Channel: none. ctx.channel and ctx.message are null: post anything this decree should say in a channel, by its id."];
  if (channel.isDMBased())
    return [
      `This command was sent by DM. ctx.channel and ctx.message are the DM with the requester (id ${channel.id}); ctx.guild is the server above.`,
    ];
  return [`Channel: #${channel.name} (id ${channel.id})`];
}

/** Where the decree was given and by whom. */
function whereLines(input: ContextInput): string[] {
  const { guild, requester, monarch, store, isBlocked } = input;
  const lines = [
    guild ? `Server: ${guild.name} (id ${guild.id})` : "Server: none (Herald isn't in a server it can act on)",
    ...channelLines(input),
    ...requesterLines(requester, monarch),
    `Now: ${new Date().toISOString()}`,
  ];
  if (!guild) return lines;
  const channels = guild.channels.cache
    .filter((c) => c.isTextBased() && !c.isThread() && !isBlocked(c.id))
    .sort((a, b) => ("position" in a && "position" in b ? a.position - b.position : 0))
    .first(MAX_CHANNELS);
  lines.push(`Server text channels: ${channels.map((c) => `#${c.name} = ${c.id}`).join(", ")}`);
  const blocked = store.blockedChannelIds();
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
  if (message.mentions.channels.size)
    lines.push(`Mentioned channels: ${message.mentions.channels.map((c) => `${c} = ${c.id}`).join(", ")}`);
  if (message.reference?.messageId) lines.push(`The command replies to message id ${message.reference.messageId}.`);
  return lines;
}

/** " (courtier <id>'s)" for a courtier's task, "" for the monarch's, as Claude is shown it. */
export function ownerNote(ownerId: string | null): string {
  return ownerId ? ` (courtier ${ownerId}'s)` : "";
}

/** What a task shares with other tasks, in the order its line says it: the events it hears and sends, the state keys it exposes. */
const SHARED = ["hears", "emits", "exposes"] as const satisfies readonly (keyof TaskSummary)[];

/**
 * " (hears Herald's posts, task:pet.fed; emits task:pet.died; exposes hunger)" for a task that shares any of SHARED (or
 * hears Herald's own posts), "" for one that doesn't.
 */
function sharedNote(t: TaskSummary): string {
  const listed = { ...t, hears: [...(t.hearsHerald ? ["Herald's posts"] : []), ...(t.hears ?? [])] };
  const parts = SHARED.flatMap((key) => (listed[key]?.length ? [`${key} ${listed[key].join(", ")}`] : []));
  return parts.length ? ` (${parts.join("; ")})` : "";
}

/** An active task as Claude is shown it: its id, what it does, whose it is, and what it shares with other tasks. */
export function taskLine(t: TaskSummary): string {
  return `- ${t.id}: ${t.description}${ownerNote(t.ownerId)}${sharedNote(t)}`;
}

/**
 * The statuses in use in the server, so code builds on them: the most worn MAX_STATUSES, and how many more there are;
 * nothing when there are none.
 */
export function statusLines(inUse: ContextInput["statusesInUse"]): string[] {
  if (!inUse.length) return [];
  const shown = inUse.slice(0, MAX_STATUSES).map((s) => `${s.name} (${s.members})`);
  const more = inUse.length > MAX_STATUSES ? `, and ${inUse.length - MAX_STATUSES} more` : "";
  return [`Statuses in use (ctx.status; name and how many members have it): ${shown.join(", ")}${more}`];
}

/** Herald's own state: tasks, statuses, the court and what generated code has stored. */
function stateLines(store: Store, activeTasks: TaskSummary[], statusesInUse: ContextInput["statusesInUse"]): string[] {
  return [
    activeTasks.length ? `Active tasks:\n${activeTasks.map(taskLine).join("\n")}` : "Active tasks: none",
    ...statusLines(statusesInUse),
    `Court: ${listOr(
      store.courtiers().map((c) => `${c.name} = ${c.user_id}`),
      "empty",
    )}`,
    `Your x_ tables: ${listOr(store.customTables(), "none")}`,
    `kv keys: ${listOr(store.kvKeys(), "none")}`,
  ];
}

/**
 * An earlier decree's text, quoted, cut to `max` if given. A declined decree's text is left out:
 * Claude's safety classifiers read the whole request, so repeating it would get later decrees declined too.
 */
function quoted(row: Pick<CommandRow, "text" | "outcome">, max?: number): string {
  if (isDeclined(row.outcome)) return "(text left out: it was declined)";
  return `"${max ? clip(row.text, max) : row.text}"`;
}

/**
 * The earlier decree this command replies to: what it asked, how it ended, the tasks it left running
 * and, for the monarch or whoever gave it, the code it ran, so the command can refine, redo, extend
 * or undo it.
 */
export function followUpLines(row: CommandRow | null | undefined, store: Store, requester: Requester): string[] {
  if (!row) return [];
  const by = row.user_id === requester.id ? "by the same requester" : row.user_id ? `by user ${row.user_id}` : "by an unknown requester";
  const lines = [
    `FOLLOW-UP: this command replies to decree #${row.id}, ${quoted(row)}, given ${by}. It ended ${row.status}${row.outcome ? `: ${row.outcome}` : "."}`,
  ];
  const tasks = store.activeTasksOf(row.id);
  if (tasks.length)
    lines.push(`Tasks #${row.id} started that are still active: ${tasks.map((t) => `${t.id} (${t.description})`).join(", ")}`);
  const snippets = commandCode(row);
  if (!snippets.length) lines.push(`#${row.id} ran no code.`);
  else if (isMonarch(requester) || row.user_id === requester.id)
    lines.push(`Code #${row.id} ran:\n${truncate(formatCode(snippets), MAX_FOLLOW_UP_CODE)}`);
  else lines.push(`#${row.id}'s code is only shown to the monarch and whoever gave it.`);
  return lines;
}

/** The decrees before this one in the same server, oldest first. */
export function recentLines(store: Store, guild: Pick<Guild, "id"> | null): string[] {
  const recent = store
    .recentCommands(RECENT_COMMANDS + 1, guild?.id)
    .slice(1)
    .reverse(); // skip the current command
  if (!recent.length) return [];
  const line = (c: (typeof recent)[number]) =>
    `- #${c.id} ${quoted(c, MAX_RECENT_TEXT)} -> ${c.status}${c.outcome ? `: ${c.outcome.slice(0, MAX_RECENT_TEXT)}` : ""}`;
  return [`Recent commands (oldest first):\n${recent.map(line).join("\n")}`];
}

/** Summarizes the situation for the model: where it is, who was mentioned, and what's been happening. */
export function describeContext(input: ContextInput): string {
  const { message, store, activeTasks, statusesInUse, requester, repliedTo } = input;
  return [
    ...whereLines(input),
    ...(message ? mentionLines(message) : []),
    ...stateLines(store, activeTasks, statusesInUse),
    ...recentLines(store, input.guild),
    ...followUpLines(repliedTo, store, requester),
  ].join("\n");
}
