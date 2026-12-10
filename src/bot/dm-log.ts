import type { Message } from "discord.js";
import type { OutboundDmInput } from "../db/index.ts";
import { fromDiscord } from "../runtime/tasks/index.ts";
import { errorMessage } from "../util/errors.ts";
import { bus } from "../util/events.ts";
import { log } from "../util/log.ts";
import type { Herald } from "./herald.ts";

/**
 * Logs a DM Herald itself sent, and announces it. Discord echoes every message the bot sends back as
 * messageCreate, so this one listener catches replies, notices and DMs from generated code alike. Only Discord's echo
 * counts: an event running code fired (ctx.client.emit) would write a DM Herald never sent into the log.
 */
export async function recordOutboundDm(herald: Herald, message: Message): Promise<void> {
  if (!fromDiscord()) return;
  const me = herald.client.user?.id;
  if (!me || message.author.id !== me) return;
  if (message.inGuild() || !message.channel.isDMBased()) return;
  try {
    const userId = await recipientOf(message, me);
    if (!userId) return;
    const entry: OutboundDmInput = {
      at: message.createdTimestamp,
      userId,
      channelId: message.channelId,
      text: message.content || embedText(message),
      files: message.attachments.size,
    };
    const userName = message.client.users.cache.get(userId)?.displayName ?? null;
    bus.emit("dm", { id: herald.store.logOutboundDm(entry), userName, ...entry });
  } catch (err) {
    log.warn(`Could not log a DM Herald sent: ${errorMessage(err)}`);
  }
}

/**
 * Who a DM went to. A DM channel Herald first hears of through its own message knows only Herald as
 * a recipient, so then the channel is fetched to learn the other one.
 */
async function recipientOf(message: Message, me: string): Promise<string | null> {
  const known = "recipientId" in message.channel ? message.channel.recipientId : null;
  if (known && known !== me) return known;
  const channel = await message.client.channels.fetch(message.channelId, { force: true });
  const fetched = channel && "recipientId" in channel ? channel.recipientId : null;
  return fetched && fetched !== me ? fetched : null;
}

/** What an embed-only message says: its embeds' titles and descriptions. */
function embedText(message: Message): string {
  return message.embeds
    .flatMap((e) => [e.title, e.description])
    .filter(Boolean)
    .join("\n");
}
