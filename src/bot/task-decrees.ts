/**
 * Decrees tasks issue (ctx.decree): a task's handler asks Herald to work something out and do it, as a typed decree does,
 * with a court member's powers, and hears how it ended. It spends real money and lends real powers, so who it runs as is
 * decided only by what Herald keeps (the task's row, the court), never by anything the code can touch:
 * - Only a task's own handlers and timers may issue one, while they run: never its setup (which runs on every restart),
 *   nor what a handler left behind, nor a decree's code, nor a task whose code a task's decree wrote
 *   (TaskRow.written_by_task).
 * - Decrees can't set off decrees, by any route: a decree's chain is marked (Chain.decreed), and so is everything that
 *   follows from it (the events, statuses and posts it causes, the tasks it sets up, their timers), so no ctx.decree
 *   along it works, whatever task calls it.
 * - It runs as someone in the court right now: the monarch's task as anyone in it, a courtier's task as its owner alone.
 *   A monarch's handler set off by a courtier's code (a fake event) may issue none: the lesser power wins.
 * - One at a time per task, and a hop along the issuing handler's chain, its code counting as that task's.
 * Everything is read from what the code gave once, as plain strings, before anything is awaited.
 */
import type { Guild, GuildTextBasedChannel } from "discord.js";
import {
  acting,
  ChannelBlockedError,
  CourtierForbiddenError,
  currentChain,
  inChain,
  isMonarch,
  outsideActing,
  type Requester,
} from "../court/index.ts";
import type { TaskRow } from "../db/index.ts";
import type { DecreeOptions, DecreeResult, HeraldCtx } from "../runtime/ctx.ts";
import { decreed, MAX_HOPS, nextHop } from "../runtime/tasks/chain.ts";
import { idOf, isDiscordId } from "../util/snowflake.ts";
import { carryOutTaskDecree, type DecreeScene } from "./decrees.ts";
import type { Herald } from "./herald.ts";

/** The longest text a task's decree may have, as a typed one is bounded by Discord's message length. */
const MAX_DECREE_TEXT = 4000;

/** What a task's decree asked for, read once from what its code gave, as plain strings. */
interface DecreeRequest {
  text: string;
  /** Who it runs as; null for the task's owner. */
  as: string | null;
  /** The message it's about, by its id and its channel's. */
  message: { id: string; channelId: string } | null;
  /** The channel it acts in, if it named one. */
  channel: string | null;
}

/** A decree's text, checked: a string of 1 to MAX_DECREE_TEXT characters, not all spaces. */
function decreeText(text: unknown): string {
  if (typeof text === "string" && text.trim() && text.length <= MAX_DECREE_TEXT) return text;
  const got = typeof text === "string" ? `${text.length} characters${text.length && !text.trim() ? " of spaces" : ""}` : typeof text;
  throw new Error(`ctx.decree takes the decree's text, a string of 1 to ${MAX_DECREE_TEXT} characters: got ${got}.`);
}

/** The message a decree is about, as its id and its channel's, each read once. */
function messageRef(message: unknown): { id: string; channelId: string } {
  if (typeof message === "object" && message !== null) {
    const { id, channelId } = message as { id?: unknown; channelId?: unknown };
    if (isDiscordId(id) && isDiscordId(channelId)) return { id, channelId };
  }
  throw new Error("ctx.decree's `message` is a message (Herald reads its id and channelId).");
}

/** What a task's code asked a decree for, each value read once and checked (see DecreeRequest). Throws if any is bad. */
function readRequest(text: unknown, options: unknown): DecreeRequest {
  const checked = decreeText(text);
  if (options === undefined || options === null) return { text: checked, as: null, message: null, channel: null };
  if (typeof options !== "object") throw new Error("ctx.decree's options are an object: { as?, message?, channel? }.");
  const { as, message, channel } = options as DecreeOptions;
  const given = (value: unknown) => value !== undefined && value !== null;
  const request: DecreeRequest = {
    text: checked,
    as: given(as) ? idOf(as, "ctx.decree's `as` is a member, a user or a user id.") : null,
    message: given(message) ? messageRef(message) : null,
    channel: given(channel) ? idOf(channel, "ctx.decree's `channel` is a channel or its id.") : null,
  };
  if (request.message && request.channel && request.channel !== request.message.channelId)
    throw new Error("ctx.decree's `message` and `channel` name different channels: give one.");
  return request;
}

/** Decrees tasks issue: each task's ctx.decree (issuerFor), and which tasks have one running. */
export class TaskDecrees {
  /** The tasks with a decree of theirs running: one at a time each. Kept in memory, so a restart clears it. */
  private readonly running = new Set<string>();

  constructor(private readonly herald: Herald) {}

  /** ctx.decree for task `taskId`'s code. */
  issuerFor(taskId: string): HeraldCtx["decree"] {
    return (text, options) => this.issue(taskId, text, options);
  }

  /**
   * Issues a decree from task `taskId`'s handler, and resolves with how it ended (a failed or declined decree is a status,
   * not an error). Rejects without spending anything if it won't start one: everything that decides that is settled first,
   * as the caller, before anything is awaited. The decree runs on even if the task is cancelled, changed or switched off
   * meanwhile, and is recorded; the lock is let go however it ends.
   */
  async issue(taskId: string, text: unknown, options: unknown): Promise<DecreeResult> {
    const row = this.issuingRow(taskId);
    if (currentChain().decreed)
      throw new Error(
        "No decree chains: what set this run off goes back to a decree a task issued (or a task such a decree wrote), so it can't issue one.",
      );
    const request = readRequest(text, options);
    const requester = this.requesterFor(row, request.as);
    const hop = nextHop(taskId);
    if (!hop) throw new Error(`Too many hops: this run is ${MAX_HOPS} events along already, so it can't issue a decree.`);
    if (this.running.has(taskId)) throw new Error(`Task ${taskId} has a decree running already: it may issue one at a time.`);
    this.running.add(taskId);
    try {
      const where = await this.sceneFor(row, request);
      const issuer = { id: row.id, description: row.description, ownerId: row.owner_id };
      const scene = { ...where, channelId: where.channel?.id ?? "", issuer };
      // Herald's own work, as no one; the decree's code a hop along the task's chain, as its own, and marked: nothing it
      // sets off, nor anything it leaves running, may issue another (and while the handler waits on it, the lock holds).
      const { commandId, result } = await outsideActing(() =>
        inChain(decreed(hop), taskId, () => carryOutTaskDecree(this.herald, scene, request.text, requester)),
      );
      return { status: result.status, note: result.text, commandId };
    } finally {
      this.running.delete(taskId);
    }
  }

  /** Task `taskId`'s row, if the code calling is one of its own handlers or timers and the task may issue decrees; else throws. */
  private issuingRow(taskId: string): TaskRow {
    const row = this.herald.tasks.handlerOf(taskId);
    if (!row)
      throw new Error(
        `ctx.decree works only in task ${taskId}'s own handlers and timers, while they run: never in its setup (which runs again on every restart), nor in what a handler left running after it ended, nor in a decree's code.`,
      );
    if (row.written_by_task)
      throw new Error(
        `Task ${taskId} can't issue decrees: its code was written by a decree task ${row.written_by_task} issued, and decrees can't set off decrees.`,
      );
    return row;
  }

  /**
   * Who a decree from task `row` runs as: `as`, else the task's owner (the monarch, for the monarch's task), who must be in
   * the court now. A courtier's task may name only its owner. Decided by the row, Herald's own, and refused when whoever is
   * acting has less power than the task's owner: a monarch's handler a courtier's code set off (a fake event) issues none.
   */
  private requesterFor(row: TaskRow, as: string | null): Requester {
    const { herald } = this;
    const owner = row.owner_id;
    const ambient = acting.getStore();
    if (owner === null ? ambient && !isMonarch(ambient) : ambient?.id !== owner)
      throw new CourtierForbiddenError("issuing a decree from a task whose run someone else's code set off");
    const id = as ?? owner ?? herald.monarchId;
    if (owner !== null && id !== owner) throw new CourtierForbiddenError("a task issuing a decree as anyone but its owner");
    const requester = herald.requesterFor(id, this.cachedName(row.guild_id, id));
    if (!requester) throw new Error(`User ${id} isn't in the court: a task's decree runs as the monarch or a courtier, never anyone else.`);
    return requester;
  }

  /** A name for user `id` from Discord's caches (their member in the task's server, else the user), for the monarch's. */
  private cachedName(guildId: string | null, id: string): string {
    const { client } = this.herald;
    const member = guildId ? client.guilds.cache.get(guildId)?.members.cache.get(id) : undefined;
    return member?.displayName ?? client.users.cache.get(id)?.username ?? "the monarch";
  }

  /**
   * Where a task's decree acts, found by Herald from the ids its code gave: the message it's about and that message's
   * channel, or the channel it named, or else the task's own channel if that's still a text channel of its server and
   * not blocked (none otherwise). Throws if what the code named isn't there.
   */
  private async sceneFor(row: TaskRow, request: DecreeRequest): Promise<Pick<DecreeScene, "guild" | "channel" | "message">> {
    const guild = row.guild_id ? (this.herald.client.guilds.cache.get(row.guild_id) ?? null) : null;
    if (request.message) {
      const { id, channelId } = request.message;
      const channel = await this.channelIn(guild, channelId);
      const message = await channel.messages.fetch(id).catch(() => null);
      if (!message) throw new Error(`ctx.decree found no message ${id} in channel ${channelId}.`);
      return { guild, channel, message };
    }
    if (request.channel) return { guild, channel: await this.channelIn(guild, request.channel), message: null };
    const own = this.herald.taskChannelId(row);
    return { guild, channel: own ? await this.channelIn(guild, own).catch(() => null) : null, message: null };
  }

  /**
   * Text channel `id` of server `guild` as Herald finds it, if it isn't blocked; else throws. Looked up as the caller (who
   * may read anything outside blocked channels), never as no one: whatever runs in the lookup, the caller's limits hold.
   */
  private async channelIn(guild: Guild | null, id: string): Promise<GuildTextBasedChannel> {
    const { herald } = this;
    if (herald.isBlockedChannel(id)) throw new ChannelBlockedError(id);
    const channel = await herald.client.channels.fetch(id).catch(() => null);
    if (!guild || !channel?.isTextBased() || channel.isDMBased() || channel.guildId !== guild.id)
      throw new Error(`ctx.decree found no text channel ${id} in this task's server.`);
    if (herald.isBlockedChannel(channel.id)) throw new ChannelBlockedError(channel.id); // a thread of a blocked channel, now it's known
    return channel;
  }
}
