import { blockedChannelIn, ChannelBlockedError, type GuardedRequest, type HeraldWebhooks, type IsBlocked } from "./channel-guard.ts";
import { acting, CourtierForbiddenError, isCourtier } from "./requester.ts";

const SNOWFLAKE = String.raw`\d+`;
const MESSAGE = `/channels/${SNOWFLAKE}/messages/${SNOWFLAKE}`;

/**
 * Discord API calls a courtier's code may make: read anything (but webhooks), post, reply, react, edit or thread
 * its own messages, and open DMs. Member edits are handled separately (nicknames, timeouts, voice),
 * and so are posts through Herald's own webhooks (personas). Everything else (kicks, bans, deletes,
 * roles, channel and server edits, permissions, making or using other webhooks...) is refused. To
 * give courtiers a new power, add its route here.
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

/**
 * Reads a courtier may not make, for all they may read: webhooks, whose addresses carry the token that posts through them
 * with a plain fetch, past every check. Herald looks up its own webhooks for personas as itself.
 */
const COURTIER_UNREADABLE = [new RegExp(`^/(channels|guilds)/${SNOWFLAKE}/webhooks$`), /^\/webhooks\//];

/** Posting through a webhook (in a thread too: that's in the query). Courtiers may only post through Herald's own. */
const WEBHOOK_POST = new RegExp(`^/webhooks/(${SNOWFLAKE})/[^/]+$`);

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

export interface CourtierRequest extends GuardedRequest {
  method: string;
}

/** Members a courtier may never edit, by user id, with how to name them in the refusal. */
export type ProtectedMembers = Readonly<Record<string, string>>;

/** What a courtier's requests are checked against besides the allowlist. */
export interface CourtierScope {
  /** Members a courtier may never edit. */
  protectedMembers?: ProtectedMembers;
  /** Herald's own webhooks, which a courtier's code may post through (as a persona). */
  webhooks?: Pick<HeraldWebhooks, "owns">;
}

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
 * Herald itself (`@me`) and `protectedMembers` (the monarch, Herald's own id) can never be edited,
 * and the only webhooks a courtier may post through are Herald's own.
 */
export function courtierDenial(request: CourtierRequest, { protectedMembers = {}, webhooks }: CourtierScope = {}): string | null {
  const method = request.method.toUpperCase();
  const route = request.fullRoute;
  if (method === "GET" && COURTIER_UNREADABLE.some((pattern) => pattern.test(route))) return "reading webhooks";
  if (COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === method && pattern.test(route))) return null;

  const member = method === "PATCH" ? route.match(MEMBER_EDIT) : null;
  if (member) return memberEditDenial(member[1]!, request.body, protectedMembers);
  const hook = method === "POST" ? route.match(WEBHOOK_POST) : null;
  if (hook) return webhooks?.owns(hook[1]!) ? null : "posting through a webhook that isn't Herald's";
  return `${method} ${route}`;
}

export function courtierMayCall(method: string, route: string, body?: unknown, scope: CourtierScope = {}): boolean {
  return courtierDenial({ method, fullRoute: route, body }, scope) === null;
}

/** A percent-encoded character in a route, and the characters URLs never need encoded (RFC 3986's unreserved). */
const ESCAPE = /%([0-9a-f]{2})/gi;
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/**
 * Whether a route reaches Discord as written. discord.js builds a URL from it, and parsing that URL resolves "." and
 * ".." segments (encoded ones too), turns backslashes into slashes, drops tabs and newlines, and cuts off a "?" or
 * "#": the guards would check one path while Discord serves another. An encoded slash can't hide a ".." either, and
 * no letter, digit or other character discord.js never encodes may be percent-encoded ("/channels/%31%30" is channel
 * 10 to Discord, but not to a pattern looking for digits).
 */
export function routeAsWritten(route: string): boolean {
  if ([...route.matchAll(ESCAPE)].some(([, hex]) => UNRESERVED.test(String.fromCharCode(Number.parseInt(hex!, 16))))) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(route);
  } catch {
    return false;
  }
  if (decoded.split(/[/\\]/).some((segment) => segment === "." || segment === "..")) return false;
  return decodeURIComponent(new URL(route, "https://discord.invalid").pathname) === decoded;
}

/** A route the guards can't check, refused for everyone (see routeAsWritten). */
export class RouteRefusedError extends Error {
  constructor(route: string) {
    super(`Herald refuses the Discord route ${JSON.stringify(route)}: it wouldn't reach Discord as written. Use the plain route.`);
    this.name = "RouteRefusedError";
  }
}

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist, and no request from anyone may touch a blocked channel (a post through one
 * of Herald's `webhooks` counts as a post in its channel) or use a route that wouldn't reach Discord as
 * written. All discord.js calls go through `queueRequest`.
 */
export function installRestGuard(
  rest: object,
  opts: { protectedMembers?: () => ProtectedMembers; isBlockedChannel?: IsBlocked; webhooks?: HeraldWebhooks } = {},
): void {
  const proto = Object.getPrototypeOf(rest) as {
    queueRequest: (request: CourtierRequest) => Promise<unknown>;
    __heraldGuarded?: boolean;
  };
  if (Object.hasOwn(proto, "__heraldGuarded")) return;
  const original = proto.queueRequest;
  proto.queueRequest = function (this: unknown, request) {
    if (!routeAsWritten(request.fullRoute)) return Promise.reject(new RouteRefusedError(request.fullRoute));
    const blocked = opts.isBlockedChannel ? blockedChannelIn(request, opts.isBlockedChannel, opts.webhooks) : null;
    if (blocked) return Promise.reject(new ChannelBlockedError(blocked));
    if (!isCourtier(acting.getStore())) return original.call(this, request);
    const denial = courtierDenial(request, { protectedMembers: opts.protectedMembers?.(), webhooks: opts.webhooks });
    if (denial) return Promise.reject(new CourtierForbiddenError(denial));
    return original.call(this, request);
  };
  proto.__heraldGuarded = true;
}
