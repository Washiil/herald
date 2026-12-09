/**
 * Casting an order once from the admin panel (the Studio's Run pane): as the monarch casting it in a DM to Herald would,
 * logged as a decree, but with no message behind it. What the order says back comes to the panel instead of Discord.
 */
import type { Guild, Message, MessageCreateOptions, TextBasedChannel } from "discord.js";
import { Collection } from "discord.js";
import { orderWork, runCommand } from "../bot/decrees.ts";
import type { Herald } from "../bot/herald.ts";
import { orderRunner } from "../court/index.ts";
import type { OrderRow } from "../db/index.ts";
import { formatResult, type RunResult } from "../runtime/sandbox.ts";
import { truncate } from "../util/text.ts";
import type { OrderCastResponse } from "./api.ts";
import { PANEL_CHANNEL_ID } from "./views.ts";

/** How many replies a cast keeps for the panel, and how much of each. */
const MAX_REPLIES = 20;
const REPLY_CHARS = 4000;
/** How a kept reply the order deleted reads. */
const DELETED = "(deleted) ";

/** What a reply (a string, or message options) reads as in the panel: its text, and a note of anything it can't show. */
function replyText(reply: string | MessageCreateOptions): string {
  if (typeof reply === "string") return reply;
  const extras = [
    reply.embeds?.length ? `${reply.embeds.length} embed${reply.embeds.length === 1 ? "" : "s"}` : null,
    reply.files?.length ? `${reply.files.length} file${reply.files.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return [reply.content ?? "", extras.length ? `(with ${extras.join(" and ")})` : ""].filter(Boolean).join(" ");
}

/**
 * Where a panel cast "is": a stand-in for a DM channel (so an order that defaults to "this channel" falls back as it would
 * in a DM) whose messages are kept for the panel, and a stand-in for the command message that gave it, from the monarch,
 * whose replies are kept the same way. Each reply stands in for the message it would have been, so code that edits or
 * deletes it, or replies to it, works as on Discord (an edit replaces the kept reply, a deletion marks it). Order code
 * reaches the rest of Discord through ctx as usual.
 */
function panelOrigin(herald: Herald, text: string, guild: Guild | null) {
  const replies: string[] = [];
  const shown = (reply: string | MessageCreateOptions) => truncate(replyText(reply), REPLY_CHARS);
  const author = herald.client.user ?? { id: "herald", bot: true, username: "Herald" };
  /** The message reply `i` would have been (-1: one past the most kept, which goes nowhere). */
  const sent = (i: number): Message =>
    ({
      id: `${PANEL_CHANNEL_ID}-${i}`,
      get content() {
        return replies[i] ?? "";
      },
      author,
      channel,
      channelId: PANEL_CHANNEL_ID,
      guild,
      edit: async (reply: string | MessageCreateOptions) => {
        if (replies[i] !== undefined) replies[i] = shown(reply);
        return sent(i);
      },
      delete: async () => {
        if (replies[i] !== undefined && !replies[i].startsWith(DELETED)) replies[i] = `${DELETED}${replies[i]}`;
        return sent(i);
      },
      react: async () => null,
      reply: keep,
    }) as unknown as Message;
  async function keep(reply: string | MessageCreateOptions): Promise<Message> {
    if (replies.length >= MAX_REPLIES) return sent(-1);
    replies.push(shown(reply));
    return sent(replies.length - 1);
  }
  const channel = {
    id: PANEL_CHANNEL_ID,
    name: "admin panel",
    isDMBased: () => true,
    isTextBased: () => true,
    isThread: () => false,
    isSendable: () => true,
    send: keep,
    sendTyping: async () => {},
  } as unknown as TextBasedChannel;
  const none = new Collection();
  const message = {
    id: PANEL_CHANNEL_ID,
    content: text,
    author: herald.client.users.cache.get(herald.monarchId) ?? { id: herald.monarchId, bot: false, username: "monarch" },
    member: null,
    guild,
    channel,
    channelId: PANEL_CHANNEL_ID,
    attachments: none,
    mentions: { users: none, members: none, roles: none, channels: none, everyone: false },
    reference: null,
    reply: keep,
    react: async () => null,
  } as unknown as Message;
  return { channel, message, replies };
}

/**
 * Casts `order` once with `args` in `guild`, as the monarch (held to a courtier's limits if a courtier saved it), on the
 * same path as a cast from Discord: logged as a decree, within the same time limit. Answers with how it went, what it
 * replied, how long it took and what its ctx.ai calls cost.
 */
export async function castFromPanel(herald: Herald, order: OrderRow, args: string, guild: Guild | null): Promise<OrderCastResponse> {
  const text = `${order.name} ${args}`.trim();
  const requester = orderRunner(herald.monarch("admin UI"), order.owner_id);
  const { channel, message, replies } = panelOrigin(herald, text, guild);
  let run: RunResult | undefined;
  const work = orderWork(
    herald,
    order,
    (commandId) => herald.buildCtx({ requester, guild, channel, message, args, attribution: { commandId } }),
    (r) => (run = r),
  );
  const origin = { channelId: PANEL_CHANNEL_ID, messageId: null, guildId: guild?.id ?? null };
  const { commandId, result, ms } = await runCommand(herald, origin, text, requester, work);
  return {
    ok: result.status === "ok",
    status: result.status,
    outcome: result.text,
    result: run ? formatResult(run) : result.text,
    replies,
    ms: Math.round(ms),
    cost: herald.store.commandCosts([commandId]).get(commandId) ?? 0,
    decreeId: commandId,
  };
}
