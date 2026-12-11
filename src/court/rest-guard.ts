import { shownRoute } from "../util/errors.ts";
import { patchOnce, wrapMethod } from "../util/patch.ts";
import {
  blockedChannelIn,
  ChannelBlockedError,
  type GuardedRequest,
  type HeraldWebhooks,
  type IsBlocked,
  WEBHOOK_ROUTE,
} from "./channel-guard.ts";
import { acting, CourtierForbiddenError, isCourtier } from "./requester.ts";

const SNOWFLAKE = String.raw`\d+`;
const MESSAGE = `/channels/${SNOWFLAKE}/messages/${SNOWFLAKE}`;

/**
 * Discord API calls a courtier's code may make: read anything (but webhooks), post, reply, react, edit or thread
 * its own messages, open DMs, answer clicks on Herald's buttons and select menus, and end Herald's polls early.
 * Member edits are handled separately (nicknames, timeouts, voice), and so are webhooks (an interaction's replies,
 * personas). Everything else (kicks, bans, deletes, roles, channel and server edits, permissions, making or using
 * other webhooks...) is refused. To give courtiers a new power, add its route here.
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
  // Answering an interaction (reply, update, defer, show a modal): only whoever got the interaction has its token.
  ["POST", new RegExp(`^/interactions/${SNOWFLAKE}/[^/]+/callback$`)],
  ["POST", new RegExp(`^/channels/${SNOWFLAKE}/polls/${SNOWFLAKE}/expire$`)], // poll.end(): Herald's own polls only
];

/**
 * Webhook lists a courtier may not read, for all they may read: a webhook's address carries the token that posts
 * through it with a plain fetch, past every check. Herald looks up its own webhooks for personas as itself.
 */
const WEBHOOK_LISTS = new RegExp(`^/(channels|guilds)/${SNOWFLAKE}/webhooks$`);
/** Posting through a webhook (in a thread too: that's in the query). */
const POST_THROUGH = /^\/[^/]+$/;
/** An interaction's reply, or one of its follow-ups, on Herald's application webhook. discord.js encodes @original. */
const REPLY = new RegExp(`^/[^/]+/messages/(@original|%40original|${SNOWFLAKE})$`);
/**
 * What courtiers may do on Herald's own application webhook, through which an interaction's replies go: follow up,
 * edit a reply or fetch one. Deleting a reply stays closed, as deletes do.
 */
const INTERACTION_REPLIES: [string, RegExp][] = [
  ["POST", POST_THROUGH], // followUp
  ["PATCH", REPLY], // editReply
  ["GET", REPLY], // fetchReply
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

export interface CourtierRequest extends GuardedRequest {
  method: string;
}

/** What a courtier's requests are checked against besides the allowlist. */
interface CourtierScope {
  /** Herald's own user id: no courtier may edit Herald as a member, by this id or by `@me`. */
  heraldId?: string;
  /** Herald's own webhooks, which a courtier's code may post through (as a persona). */
  webhooks?: Pick<HeraldWebhooks, "owns">;
  /** Herald's application id: its webhook carries the replies to interactions, which courtiers may make. */
  applicationId?: string;
}

/** The keys a JSON body will actually send. Keys set to undefined are dropped by JSON.stringify. */
function sentFields(body: unknown): string[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return Object.entries(body)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
}

/** Why a courtier may not make this member edit, or null if they may. */
function memberEditDenial(target: string, body: unknown, heraldId: string | undefined): string | null {
  if (SELF.has(target) || target === heraldId) return "changing Herald";
  const fields = sentFields(body);
  if (fields?.length && fields.every((f) => COURTIER_MEMBER_FIELDS.has(f))) return null;
  return "changing a member's roles or anything but their nickname, timeout or voice state";
}

/**
 * Why a courtier may not make this request on webhook `id` (`rest` is the route after its id), or null if they may.
 * On Herald's application webhook they may answer interactions; through Herald's persona webhooks they may post.
 * Every other webhook is closed, reading included. The refusal names the route only up to the id (see shownRoute).
 */
function webhookDenial(method: string, id: string, rest: string, { webhooks, applicationId }: CourtierScope): string | null {
  const allows = (rules: [string, RegExp][]) => rules.some(([allowed, pattern]) => allowed === method && pattern.test(rest));
  if (id === applicationId && allows(INTERACTION_REPLIES)) return null;
  if (method === "POST" && POST_THROUGH.test(rest)) return webhooks?.owns(id) ? null : "posting through a webhook that isn't Herald's";
  return method === "GET" ? "reading webhooks" : `${method} ${shownRoute(`/webhooks/${id}${rest}`)}`;
}

/**
 * Returns why a courtier may not make this request, or null if they may.
 * Members may be edited, the monarch included, but never Herald itself (`@me`, or `heraldId`),
 * and webhooks are only open as far as `webhookDenial` says.
 */
export function courtierDenial(request: CourtierRequest, scope: CourtierScope = {}): string | null {
  const method = request.method.toUpperCase();
  const route = request.fullRoute;
  const hook = route.match(WEBHOOK_ROUTE);
  if (hook) return webhookDenial(method, hook[1]!, hook[2] ?? "", scope);
  if (method === "GET" && WEBHOOK_LISTS.test(route)) return "reading webhooks";
  if (COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === method && pattern.test(route))) return null;

  const member = method === "PATCH" ? route.match(MEMBER_EDIT) : null;
  if (member) return memberEditDenial(member[1]!, request.body, scope.heraldId);
  return `${method} ${shownRoute(route)}`;
}

/** A percent-encoded character in a route, and the characters URLs never need encoded (RFC 3986's unreserved). */
const ESCAPE = /%([0-9a-f]{2})/gi;
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;
/** A route segment that's an id led by a zero, which no id Discord gives out is. */
const ZERO_LED_ID = /^0\d+$/;
/** The segments a code follows (an invite's, a template's), never an id, so all digits led by a zero is just a code. */
const CODES_FOLLOW = new Set(["invites", "templates"]);

/**
 * Whether a route reaches Discord as written. discord.js builds a URL from it, and parsing that URL resolves "." and
 * ".." segments (encoded ones too), turns backslashes into slashes, drops tabs and newlines, and cuts off a "?" or
 * "#": the guards would check one path while Discord serves another. An encoded slash can't hide a ".." either, and
 * no letter, digit or other character discord.js never encodes may be percent-encoded ("/channels/%31%30" is channel
 * 10 to Discord, but not to a pattern looking for digits). Nor may an id be led by a zero (an invite's or a template's
 * code may: it's no id): Discord may read "/channels/010" as channel 10, while the guards compare ids as written, for
 * everyone (whether a channel is blocked, whether a webhook is Herald's) as for a courtier (whether they edit Herald).
 */
export function routeAsWritten(route: string): boolean {
  if ([...route.matchAll(ESCAPE)].some(([, hex]) => UNRESERVED.test(String.fromCharCode(Number.parseInt(hex!, 16))))) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(route);
  } catch {
    return false;
  }
  const segments = decoded.split(/[/\\]/);
  const zeroLedId = (segment: string, i: number) => ZERO_LED_ID.test(segment) && !CODES_FOLLOW.has(segments[i - 1] ?? "");
  if (segments.some((segment, i) => segment === "." || segment === ".." || zeroLedId(segment, i))) return false;
  return decodeURIComponent(new URL(route, "https://discord.invalid").pathname) === decoded;
}

/**
 * A request the guards can't check, refused for everyone, saying `why`: by default, that its route wouldn't reach Discord
 * as written (see routeAsWritten).
 */
export class RouteRefusedError extends Error {
  constructor(route: string, why = "it wouldn't reach Discord as written. Use the plain route.") {
    super(`Herald refuses the Discord route ${JSON.stringify(shownRoute(route))}: ${why}`);
    this.name = "RouteRefusedError";
  }
}

/** Why a request whose body is sent as given (passThroughBody) is refused: no guard can read what it says. */
const UNREAD_BODY = "its body would be sent as given (passThroughBody), which Herald can't read. Send it as discord.js does.";

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist, and no request from anyone may touch a blocked channel (a post through one
 * of Herald's `webhooks` counts as a post in its channel), use a route that wouldn't reach Discord as
 * written, or send a body unread. All discord.js calls go through `queueRequest`. `heraldId` and `applicationId` are
 * Herald's user and application ids, once it's logged in.
 */
export function installRestGuard(
  rest: object,
  opts: {
    heraldId?: () => string | undefined;
    isBlockedChannel?: IsBlocked;
    webhooks?: HeraldWebhooks;
    applicationId?: () => string | undefined;
  } = {},
): void {
  const proto = Object.getPrototypeOf(rest);
  patchOnce(proto, "__heraldGuarded", () =>
    wrapMethod(proto, "queueRequest", function (this: unknown, original: (request: CourtierRequest) => Promise<unknown>, request) {
      if (!routeAsWritten(request.fullRoute)) return Promise.reject(new RouteRefusedError(request.fullRoute));
      if (request.passThroughBody) return Promise.reject(new RouteRefusedError(request.fullRoute, UNREAD_BODY));
      const blocked = opts.isBlockedChannel ? blockedChannelIn(request, opts.isBlockedChannel, opts.webhooks) : null;
      if (blocked) return Promise.reject(new ChannelBlockedError(blocked));
      if (!isCourtier(acting.getStore())) return original.call(this, request);
      const denial = courtierDenial(request, {
        heraldId: opts.heraldId?.(),
        webhooks: opts.webhooks,
        applicationId: opts.applicationId?.(),
      });
      if (denial) return Promise.reject(new CourtierForbiddenError(denial));
      return original.call(this, request);
    }),
  );
}
