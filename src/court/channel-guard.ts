/**
 * Blocked channels: channels Herald stays out of entirely. Nothing may read, post or act in them
 * (whoever is asking, the monarch included), and their events never reach any listener. Blocking a
 * category covers its channels, and blocking a channel covers its threads.
 */
import { patchOnce } from "../util/patch.ts";

/** Whether a channel id is blocked, counting its parents (a thread's channel, a channel's category). */
export type IsBlocked = (channelId: string) => boolean;

/** Enough of a channel to find its parent: a thread's channel, or a channel's category. */
interface Parented {
  parentId?: string | null;
}

/** A channel id as Discord writes ids: digits, not led by a zero. */
const PLAIN_ID = /^[1-9]\d*$/;

export class ChannelBlockedError extends Error {
  /** `channelId` is the blocked channel, or an id Herald can't be sure isn't one (see blockedChannelIn). */
  constructor(channelId: string) {
    super(
      PLAIN_ID.test(channelId)
        ? `Channel ${channelId} is blocked: Herald stays out of it.`
        : `Channel id ${JSON.stringify(channelId)} isn't written as Discord writes ids, so Herald can't tell it isn't a blocked channel: give it plainly.`,
    );
    this.name = "ChannelBlockedError";
  }
}

/** How many parents to follow: thread -> channel -> category. */
const MAX_DEPTH = 3;

/** A channel id followed by its known parents (thread -> channel -> category), via `lookup`. */
export function channelLineage(id: string, lookup: (id: string) => Parented | undefined): string[] {
  const ids = [id];
  for (let current = lookup(id); current?.parentId && ids.length < MAX_DEPTH; current = lookup(current.parentId)) {
    ids.push(current.parentId);
  }
  return ids;
}

// --- REST ---

/** A Discord API request as the guards see it: its route (without the query), its query and its body. */
export interface GuardedRequest {
  fullRoute: string;
  query?: URLSearchParams;
  body?: unknown;
  /** Whether the body is sent as given, unread by JSON (neither Herald nor discord.js does so): no guard could read it. */
  passThroughBody?: boolean;
}

/**
 * Herald's own webhooks, which its personas post through: which webhooks are Herald's, and the channel each posts in.
 * A post through one counts as a post in that channel.
 */
export interface HeraldWebhooks {
  owns(webhookId: string): boolean;
  channelOf(webhookId: string): string | undefined;
}

const CHANNEL_ROUTE = /^\/channels\/(\d+)/;
/** Any route on one webhook: its id, and what follows (`/<token>` to post, `/<token>/messages/<id>` for a message). */
export const WEBHOOK_ROUTE = /^\/webhooks\/(\d+)(\/.*)?$/;
/**
 * Body fields that point at a channel: moving a member to voice, creating or moving a channel in a category, following
 * a channel into another, and the server's own channels (where Discord posts its system messages, its rules, its updates
 * and safety alerts, and the voice channel it moves idle members to).
 */
const CHANNEL_FIELDS = [
  "channel_id",
  "parent_id",
  "webhook_channel_id",
  "system_channel_id",
  "rules_channel_id",
  "public_updates_channel_id",
  "safety_alerts_channel_id",
  "afk_channel_id",
] as const;

/** Whether `value` is an object whose fields may be read (not an array). */
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * A channel a body names, as JSON will send it: a string as it is, a number as its digits; null for none. Anything else
 * (a bigint, an object, which may turn themselves into any id as they're sent) is named by its type, which no channel
 * id matches, so it's refused.
 */
function bodyChannel(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" || typeof value === "number" ? String(value) : `(${typeof value})`;
}

/**
 * The channels a Discord API request touches, as written: the one in its route (or, for one of Herald's webhooks, the
 * channel it posts in), the thread its query names (a webhook post in a thread), and any its body points at, the channel
 * of a message it forwards included.
 */
function channelsInRequest(request: GuardedRequest, webhooks?: HeraldWebhooks): string[] {
  const ids: string[] = [];
  const routed = request.fullRoute.match(CHANNEL_ROUTE)?.[1];
  if (routed) ids.push(routed);
  const hook = request.fullRoute.match(WEBHOOK_ROUTE)?.[1];
  const hookChannel = hook ? webhooks?.channelOf(hook) : undefined;
  if (hookChannel) ids.push(hookChannel);
  const thread = request.query?.get("thread_id");
  if (thread) ids.push(thread);
  const body = request.body;
  if (!isRecord(body)) return ids;
  const reference = body.message_reference; // a forward names the message's channel; a reply, none
  const named = [...CHANNEL_FIELDS.map((field) => body[field]), isRecord(reference) ? reference.channel_id : undefined];
  return [...ids, ...named.map(bodyChannel).filter((id): id is string => id !== null)];
}

/**
 * The blocked channel a request touches, or null if it touches none. An id written as Discord never writes ids ("0400…"
 * led by a zero, " 400", 4.5, a bigint) counts as one: Discord may read it as a channel other than the one checked.
 */
export function blockedChannelIn(request: GuardedRequest, isBlocked: IsBlocked, webhooks?: HeraldWebhooks): string | null {
  return channelsInRequest(request, webhooks).find((id) => !PLAIN_ID.test(id) || isBlocked(id)) ?? null;
}

// --- gateway events ---

type Loose = Record<string, any>;

/** A channel's id and its parent's, if `o` is a discord.js channel (only channels have isThread). */
function channelIds(o: Loose | null | undefined): string[] {
  if (!o || typeof o !== "object" || typeof o.isThread !== "function") return [];
  return [o.id, o.parentId].filter((id): id is string => typeof id === "string");
}

/**
 * The channels an event argument is about: a channel itself, or anything with a channelId or channel
 * (messages, voice states, typing, interactions, invites), a reaction's message, or a poll vote's poll.
 */
function channelsOf(arg: unknown): string[] {
  if (!arg || typeof arg !== "object") return [];
  const o = arg as Loose;
  const ids = [...channelIds(o), ...channelIds(o.channel), ...channelIds(o.message?.channel), ...channelIds(o.poll?.channel)];
  for (const id of [o.channelId, o.message?.channelId, o.poll?.channelId]) if (typeof id === "string") ids.push(id);
  return ids;
}

/** The channels a client event's arguments are about. */
export function channelsInEvent(args: unknown[]): string[] {
  return args.flatMap(channelsOf);
}

/**
 * Patches `client.emit` so events from blocked channels are dropped before any listener sees them:
 * Herald's own router, tasks, collectors and anything generated code registered. The patch can't be replaced or
 * deleted (`delete ctx.client.emit` would bring back the prototype's, unguarded).
 */
export function installChannelBlockGuard(client: object, isBlocked: IsBlocked): void {
  const target = client as { emit: (event: string | symbol, ...args: unknown[]) => boolean };
  patchOnce(target, "__heraldChannelsGuarded", () => {
    const original = target.emit;
    const emit = function (this: unknown, event: string | symbol, ...args: unknown[]) {
      if (channelsInEvent(args).some(isBlocked)) return false;
      return original.call(this, event, ...args);
    };
    Object.defineProperty(target, "emit", { value: emit, writable: false, configurable: false, enumerable: false });
  });
}
