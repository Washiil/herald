import { AttachmentBuilder, type Message } from "discord.js";
import { type BuiltinReply, handleBuiltin } from "../builtins/index.ts";
import type { Requester } from "../court/index.ts";
import { matchOrder } from "../orders/index.ts";
import { castOrder, handleDecree } from "./decrees.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";

/**
 * Returns the command text if `message` is addressed to the bot, else null.
 * In a server that means an @mention; in a DM every message counts (a stray mention is stripped).
 */
export function extractCommand(message: Message, botId: string): string | null {
  const strip = () => message.content.replace(new RegExp(`<@!?${botId}>`, "g"), "").trim();
  if (message.channel.isDMBased()) return strip();
  return message.mentions.users.has(botId) ? strip() : null;
}

/** Sends a built-in's reply privately; in a server, the command gets 📬 (or ❌ if the DM failed). */
async function answerBuiltin(message: Message, requester: Requester, reply: BuiltinReply): Promise<void> {
  const files = reply.file ? [new AttachmentBuilder(Buffer.from(reply.file.content), { name: reply.file.name })] : [];
  const sent = await tellPrivately(message, requester, reply.text, files);
  if (message.inGuild()) await message.react(sent ? "📬" : "❌").catch(() => {});
}

/**
 * Routes a message: only the monarch and courtiers are heard. A command is tried as a built-in
 * (an empty one gets the help text), then as a saved order, and otherwise is a decree for Claude.
 */
export async function onMessage(herald: Herald, message: Message): Promise<void> {
  if (message.author.bot) return;
  if (!message.inGuild() && !message.channel.isDMBased()) return;
  const me = herald.client.user;
  if (!me) return;
  const command = extractCommand(message, me.id);
  if (command === null) return;
  const requester = herald.requesterFor(message.author.id, message.member?.displayName ?? message.author.username);
  if (!requester) return;

  const { store, tasks } = herald;
  const builtin = await handleBuiltin(command || "help", {
    store,
    tasks,
    requester,
    findMember: herald.memberFinderFor(message),
    findChannel: herald.channelFinderFor(message),
    guildId: herald.guildFor(message)?.id,
  });
  if (builtin) return answerBuiltin(message, requester, builtin);

  const cast = matchOrder(command, (name) => store.getOrder(name));
  if (cast) return castOrder(herald, message, command, cast.order, cast.args, requester);

  return handleDecree(herald, message, command, requester);
}
