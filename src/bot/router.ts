import { AttachmentBuilder, type Message } from "discord.js";
import { type BuiltinReply, handleBuiltin } from "../builtins/index.ts";
import { fromDiscord, type Requester } from "../court/index.ts";
import type { HandledAs, InboundInput } from "../db/index.ts";
import { resolveChannel } from "../discord/channels.ts";
import { memberFinder } from "../discord/members.ts";
import { bus } from "../util/events.ts";
import { handleDecree } from "./decrees.ts";
import { repliedDecree } from "./follow-up.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately, UNDELIVERED } from "./notify.ts";

/**
 * Returns the command text if `message` is addressed to the bot, else null.
 * In a server that means an @mention in its text; in a DM every message counts (a stray mention is stripped).
 * A reply that only pings Herald is not addressed to it here: see `addressedCommand`.
 */
export function extractCommand(message: Message, botId: string): string | null {
  const mention = new RegExp(`<@!?${botId}>`, "g");
  const strip = () => message.content.replace(mention, "").trim();
  if (message.channel.isDMBased()) return strip();
  return mention.test(message.content) ? strip() : null;
}

/**
 * The command text if `message` is addressed to Herald: an @mention or DM (`extractCommand`), or a
 * reply that pings Herald and follows up on a decree. A pinging reply to anything else Herald posted,
 * such as a task's message, is chatter and not a command.
 */
async function addressedCommand(herald: Herald, message: Message, botId: string): Promise<string | null> {
  const command = extractCommand(message, botId);
  if (command !== null || !message.mentions.users.has(botId)) return command;
  return (await repliedDecree(message, herald.store)) ? message.content.trim() : null;
}

/** Sends a built-in's reply privately; in a server, the command gets 📬 (or 📭 if the DM couldn't be delivered). */
async function answerBuiltin(message: Message, requester: Requester, reply: BuiltinReply): Promise<void> {
  const files = reply.file ? [new AttachmentBuilder(Buffer.from(reply.file.content), { name: reply.file.name })] : [];
  const sent = await tellPrivately(message, requester, reply.text, files);
  if (message.inGuild()) await message.react(sent ? "📬" : UNDELIVERED).catch(() => {});
}

/** Logs what Herald made of the message being routed (with the decree's command, if any). */
type Recorder = (as: HandledAs, commandId?: number) => void;

/**
 * Routes a message: only the monarch and courtiers are heard. A command is tried as a built-in
 * (an empty one gets the help text), and otherwise is a decree for Claude.
 * Every message addressed to Herald (a DM or @mention) is logged once, as soon as it's known what
 * it will be handled as (ignored ones included); other server chatter never is.
 * Only Discord gives commands: an event that running code fired (ctx.client.emit, from a decree or a task) is never
 * one, nor even looked at, whose message it claims to be, as it would borrow that person's powers.
 */
export async function onMessage(herald: Herald, message: Message): Promise<void> {
  if (!fromDiscord()) return;
  // Bots and webhooks (Herald's own personas among them) never give commands.
  if (message.author.bot || message.webhookId) return;
  if (!message.inGuild() && !message.channel.isDMBased()) return;
  const me = herald.client.user;
  if (!me) return;
  const command = await addressedCommand(herald, message, me.id);
  if (command === null) return;
  const name = message.member?.displayName ?? message.author.username;
  const record: Recorder = (as, commandId) => recordInbound(herald, message, name, as, commandId ?? null);
  const requester = herald.requesterFor(message.author.id, name);
  if (!requester) return record("ignored");
  return obey(herald, message, command, requester, record);
}

/** Carries out a command from the monarch or a courtier, recording what it's handled as before any slow work. */
async function obey(herald: Herald, message: Message, command: string, requester: Requester, record: Recorder): Promise<void> {
  const { store, tasks, statuses } = herald;
  const guild = herald.guildFor(message);
  const builtin = await handleBuiltin(command || "help", {
    store,
    tasks,
    statuses,
    requester,
    monarchId: herald.monarchId,
    findMember: memberFinder(guild),
    findChannel: (query) => resolveChannel(guild, query),
    guildId: guild?.id,
  });
  if (builtin) {
    record("builtin");
    return answerBuiltin(message, requester, builtin);
  }
  return handleDecree(herald, message, command, requester, (id) => record("decree", id));
}

/** Logs a message addressed to Herald and announces it. */
function recordInbound(herald: Herald, message: Message, userName: string, handledAs: HandledAs, commandId: number | null): void {
  const entry: InboundInput = {
    at: message.createdTimestamp,
    userId: message.author.id,
    userName,
    guildId: message.guildId,
    channelId: message.channelId,
    isDm: message.channel.isDMBased(),
    text: message.content,
    handledAs,
    commandId,
  };
  bus.emit("message", { id: herald.store.logInbound(entry), ...entry });
}
