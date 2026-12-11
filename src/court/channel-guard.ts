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

export class ChannelBlockedError extends Error {
  constructor(channelId: string) {
    super(`Channel ${channelId} is blocked: Herald stays out of it.`);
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
/** Body fields that point at a channel: moving a member to voice, creating a channel in a category. */
const CHANNEL_FIELDS = ["channel_id", "parent_id"] as const;

/**
 * The channels a Discord API request touches: the one in its route (or, for one of Herald's webhooks, the channel it
 * posts in), the thread its query names (a webhook post in a thread), and any its body points at.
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
  if (!body || typeof body !== "object" || Array.isArray(body)) return ids;
  for (const field of CHANNEL_FIELDS) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") ids.push(value);
  }
  return ids;
}

/** The blocked channel a request touches, or null if it touches none. */
export function blockedChannelIn(request: GuardedRequest, isBlocked: IsBlocked, webhooks?: HeraldWebhooks): string | null {
  return channelsInRequest(request, webhooks).find(isBlocked) ?? null;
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
