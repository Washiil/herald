import { blockedChannelIn, ChannelBlockedError, type IsBlocked } from "./channel-guard.ts";
import { acting, CourtierForbiddenError, isCourtier } from "./requester.ts";

const SNOWFLAKE = String.raw`\d+`;
const MESSAGE = `/channels/${SNOWFLAKE}/messages/${SNOWFLAKE}`;

/**
 * Discord API calls a courtier's code may make: read anything, post, reply, react, edit or thread
 * its own messages, and open DMs. Member edits are handled separately (nicknames, timeouts, voice).
 * Everything else (kicks, bans, deletes, roles, channel and server edits, permissions, webhooks...)
 * is refused. To give courtiers a new power, add its route here.
 */
const COURTIER_ALLOWED: [string, RegExp][] = [
  ["GET", /^\/.*/],
  ["POST", new RegExp(`^/channels/${SNOWFLAKE}/messages$`)],
  ["POST", new RegExp(`^/channels/${SNOWFLAKE}/typing$`)],
  ["PATCH", new RegExp(`^${MESSAGE}$`)], // the bot can only edit its own messages
  ["PUT", new RegExp(`^${MESSAGE}/reactions/[^/]+/@me$`)],
  ["DELETE", new RegExp(`^${MESSAGE}/reactions/[^/]+/@me$`)],
  ["POST", new RegExp(`^(${MESSAGE})?/threads$|^/channels/${SNOWFLAKE}/threads$`)],
  ["POST", /^\/users\/@me\/channels$/],
];

/** PATCH on a guild member: nicknames, timeouts, voice (mute, deafen, move), but also roles and flags. */
const MEMBER_EDIT = new RegExp(`^/guilds/${SNOWFLAKE}/members/(${SNOWFLAKE}|@me|%40me)$`); // discord.js encodes @me
const SELF = new Set(["@me", "%40me"]);
/**
 * The member fields a courtier may change: nickname, timeout, and voice (server mute, deafen, move or
 * disconnect). Roles and flags stay with the monarch. discord.js's timeout() sends the camelCase key
 * alongside the API one (Discord ignores it), so both are accepted.
 */
const COURTIER_MEMBER_FIELDS = new Set([
  "nick",
  "communication_disabled_until",
  "communicationDisabledUntil",
  "mute",
  "deaf",
  "channel_id",
]);

export interface CourtierRequest {
  method: string;
  fullRoute: string;
  body?: unknown;
}

/** Members a courtier may never edit, by user id, with how to name them in the refusal. */
export type ProtectedMembers = Readonly<Record<string, string>>;

/** The keys a JSON body will actually send. Keys set to undefined are dropped by JSON.stringify. */
function sentFields(body: unknown): string[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return Object.entries(body)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
}

/** Why a courtier may not make this member edit, or null if they may. */
function memberEditDenial(target: string, body: unknown, protectedMembers: ProtectedMembers): string | null {
  if (SELF.has(target)) return "changing Herald";
  if (protectedMembers[target]) return `changing ${protectedMembers[target]}`;
  const fields = sentFields(body);
  if (fields?.length && fields.every((f) => COURTIER_MEMBER_FIELDS.has(f))) return null;
  return "changing a member's roles or anything but their nickname, timeout or voice state";
}

/**
 * Returns why a courtier may not make this request, or null if they may.
 * Herald itself (`@me`) and `protectedMembers` (the monarch, Herald's own id) can never be edited.
 */
export function courtierDenial(request: CourtierRequest, protectedMembers: ProtectedMembers = {}): string | null {
  const method = request.method.toUpperCase();
  const route = request.fullRoute;
  if (COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === method && pattern.test(route))) return null;

  const member = method === "PATCH" ? route.match(MEMBER_EDIT) : null;
  if (member) return memberEditDenial(member[1]!, request.body, protectedMembers);
  return `${method} ${route}`;
}

export function courtierMayCall(method: string, route: string, body?: unknown, protectedMembers: ProtectedMembers = {}): boolean {
  return courtierDenial({ method, fullRoute: route, body }, protectedMembers) === null;
}

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist, and no request from anyone may touch a blocked channel. All discord.js
 * calls go through `queueRequest`.
 */
export function installRestGuard(
  rest: object,
  opts: { protectedMembers?: () => ProtectedMembers; isBlockedChannel?: IsBlocked } = {},
): void {
  const proto = Object.getPrototypeOf(rest) as {
    queueRequest: (request: CourtierRequest) => Promise<unknown>;
    __heraldGuarded?: boolean;
  };
  if (proto.__heraldGuarded) return;
  const original = proto.queueRequest;
  proto.queueRequest = function (this: unknown, request) {
    const blocked = opts.isBlockedChannel ? blockedChannelIn(request, opts.isBlockedChannel) : null;
    if (blocked) return Promise.reject(new ChannelBlockedError(blocked));
    if (!isCourtier(acting.getStore())) return original.call(this, request);
    const denial = courtierDenial(request, opts.protectedMembers?.() ?? {});
    if (denial) return Promise.reject(new CourtierForbiddenError(denial));
    return original.call(this, request);
  };
  proto.__heraldGuarded = true;
}
