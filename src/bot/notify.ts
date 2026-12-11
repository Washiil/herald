import type { AttachmentBuilder, Client, Message } from "discord.js";
import type { Requester } from "../court/index.ts";
import { sendInChunks } from "../discord/messages.ts";
import { log } from "../util/log.ts";

/** Added in a server when a private reply (a built-in's answer, why a decree failed) couldn't be delivered (DMs closed, say). */
export const UNDELIVERED = "📭";

/** DMs a user. Returns false if the DM couldn't be delivered (e.g. DMs closed). */
export async function tellUser(client: Client, userId: string, text: string, files: AttachmentBuilder[] = []): Promise<boolean> {
  try {
    const user = await client.users.fetch(userId);
    await sendInChunks(text, files, (payload) => user.send(payload));
    return true;
  } catch {
    log.warn(`Could not DM ${userId}:\n${text}`);
    return false;
  }
}

/** Replies to `message`, continuing in its channel when the text needs more than one message. */
export async function replyInChunks(message: Message, text: string, files: AttachmentBuilder[] = []): Promise<void> {
  await sendInChunks(text, files, (payload, i) =>
    i === 0 ? message.reply(payload) : message.channel.isSendable() ? message.channel.send(payload) : null,
  );
}

/** Tells the requester something privately: by DM from a server, or as a reply inside the DM. False if it couldn't be delivered. */
export async function tellPrivately(
  message: Message,
  requester: Requester,
  text: string,
  files: AttachmentBuilder[] = [],
): Promise<boolean> {
  if (message.inGuild()) return tellUser(message.client, requester.id, text, files);
  try {
    await replyInChunks(message, text, files);
    return true;
  } catch (err) {
    log.error("DM reply failed", err);
    return false;
  }
}
