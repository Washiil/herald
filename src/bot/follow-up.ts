import type { Message } from "discord.js";
import type { CommandRow, Store } from "../db/index.ts";
import { reportedCommandId } from "./reports.ts";

/**
 * The earlier decree (or order cast) a message follows up on: the one it replies to, or the one
 * behind a Herald message it replies to. What Herald posts for a decree (a summary, an answer) is
 * a reply to the decree, and the report DM'd from a server when one failed or was declined names
 * it. Null if it replies to anything else.
 */
export async function repliedDecree(message: Message, store: Store): Promise<CommandRow | null> {
  const replyTo = message.reference?.messageId;
  if (!replyTo) return null;
  const direct = store.commandByMessage(replyTo);
  if (direct) return direct;
  const replied = await message.fetchReference().catch(() => null);
  if (!replied || replied.author.id !== message.client.user.id) return null;
  const behind = replied.reference?.messageId;
  if (behind) return store.commandByMessage(behind);
  const reported = reportedCommandId(replied.content);
  return reported === null ? null : store.getCommand(reported);
}
