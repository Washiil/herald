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
import { grantedPowers, type Named, POWERS, type Power, powerFor } from "./powers.ts";
import { acting, CourtierForbiddenError, isCourtier } from "./requester.ts";
import { ID, MEMBER, SELF } from "./routes.ts";

const MESSAGE = `/channels/${ID}/messages/${ID}`;

/**
 * Discord API calls a courtier's code may make: read anything (but webhooks), post, reply, react, edit or thread
 * its own messages, open DMs, answer clicks on Herald's buttons and select menus, and end Herald's polls early.
 * Member edits are handled separately (nicknames, timeouts, voice), and so are webhooks (an interaction's replies,
 * personas). Everything else (kicks, bans, deletes, roles, channel and server edits, permissions, making or using
 * other webhooks...) is refused, unless a power the monarch granted the courtier opens it (powers.ts). To give every
 * courtier more, add its route here; to let the monarch grant it to some, add a power.
 */
const COURTIER_ALLOWED: [string, RegExp][] = [
  ["GET", /^\/.*/],
  ["POST", new RegExp(`^/channels/${ID}/messages$`)],
  ["POST", new RegExp(`^/channels/${ID}/typing$`)],
  ["PATCH", new RegExp(`^${MESSAGE}$`)], // the bot can only edit its own messages
  ["PUT", new RegExp(`^${MESSAGE}/reactions/[^/]+/@me$`)],
  ["DELETE", new RegExp(`^${MESSAGE}/reactions/[^/]+/@me$`)],
  ["POST", new RegExp(`^(${MESSAGE})?/threads$|^/channels/${ID}/threads$`)],
  ["POST", /^\/users\/@me\/channels$/],
  // Answering an interaction (reply, update, defer, show a modal): only whoever got the interaction has its token.
  ["POST", new RegExp(`^/interactions/${ID}/[^/]+/callback$`)],
  ["POST", new RegExp(`^/channels/${ID}/polls/${ID}/expire$`)], // poll.end(): Herald's own polls only
];

/**
 * Webhook lists a courtier may not read, for all they may read: a webhook's address carries the token that posts
 * through it with a plain fetch, past every check. Herald looks up its own webhooks for personas as itself.
 */
const WEBHOOK_LISTS = new RegExp(`^/(channels|guilds)/${ID}/webhooks$`);
/** Posting through a webhook (in a thread too: that's in the query). */
const POST_THROUGH = /^\/[^/]+$/;
/** An interaction's reply, or one of its follow-ups, on Herald's application webhook. discord.js encodes @original. */
const REPLY = new RegExp(`^/[^/]+/messages/(@original|%40original|${ID})$`);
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
const MEMBER_EDIT = new RegExp(`^/guilds/${ID}/members/(${MEMBER})$`);
/**
 * The member fields a courtier may change: nickname, timeout, and voice (server mute, deafen, move or
 * disconnect). Roles open with the roles power (powers.ts); flags stay with the monarch. discord.js's timeout() sends
 * the camelCase key alongside the API one (Discord ignores it), so both are accepted.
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
  /** The powers the monarch has granted the courtier (powers.ts), which open calls past the allowlist: asked only then. */
  powers?: () => readonly Power[];
  /** The monarch's user id: no power kicks or bans them. */
  monarchId?: string;
  /** Whether Herald has a role in a server, or may have (when that can't be told): no power changes or deletes one. */
  heraldMayHaveRole?: (guildId: string, roleId: string) => boolean;
  /** Whether a channel is known to be a server's (a thread's too): no power that names a channel acts in a DM, nor elsewhere. */
  isGuildChannel?: (channelId: string) => boolean;
}

/** Whether a route's member is Herald: `@me` (as written, or as discord.js encodes it) or Herald's own id. */
const isHerald = (member: string, heraldId: string | undefined) => SELF.has(member) || member === heraldId;

/** The keys a JSON body will actually send. Keys set to undefined are dropped by JSON.stringify. */
function sentFields(body: unknown): string[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return Object.entries(body)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
}

/**
 * Why a courtier may not make this member edit, or null if they may: it changes only the fields every courtier may, and
 * any their `powers` open, of anyone but Herald.
 */
function memberEditDenial(target: string, body: unknown, heraldId: string | undefined, powers: readonly Power[]): string | null {
  if (isHerald(target, heraldId)) return "changing Herald";
  const opened = new Set(powers.flatMap((power) => power.memberFields ?? []));
  const fields = sentFields(body);
  const refused = fields?.filter((f) => !COURTIER_MEMBER_FIELDS.has(f) && !opened.has(f)) ?? [];
  if (fields?.length && !refused.length) return null;
  // A courtier whose powers open fields is told which of the fields sent stay closed, rather than that roles do.
  if (opened.size && refused.length) return `changing a member's ${refused.join(", ")}`;
  return "changing a member's roles or anything but their nickname, timeout or voice state";
}

/**
 * Why a power may not make a call it opens, given what the call names, whatever else is granted; null if it may. No power
 * acts on Herald, as the member a call acts on or a role Herald may have (but @everyone, which Herald's Administrator
 * doesn't come from), one that spares the monarch never acts on them, and none acts in a channel not known to be a
 * server's. What can't be told is refused: who the monarch is, Herald's roles, the channel's kind.
 */
function targetDenial({ key, sparesMonarch }: Power, { member, guild, role, channel }: Named, scope: CourtierScope): string | null {
  const using = (how: string) => `using the ${key} power ${how}`;
  if (member !== undefined && isHerald(member, scope.heraldId)) return using("on Herald");
  const mayBeMonarch = scope.monarchId === undefined || member === scope.monarchId;
  if (member !== undefined && sparesMonarch && mayBeMonarch) return using("on the monarch");
  const mayBeHeralds = guild !== undefined && role !== undefined && role !== guild && (scope.heraldMayHaveRole?.(guild, role) ?? true);
  if (mayBeHeralds) return using("on a role that may be Herald's");
  if (channel !== undefined && !scope.isGuildChannel?.(channel))
    return using("in a channel not known to be a server's (if it is, fetch it first)");
  return null;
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
 * and webhooks are only open as far as `webhookDenial` says. Past the allowlist, the powers granted them open more,
 * never on Herald (`targetDenial`); what no power opens is refused as it always was.
 */
export function courtierDenial(request: CourtierRequest, scope: CourtierScope = {}): string | null {
  const method = request.method.toUpperCase();
  const route = request.fullRoute;
  const hook = route.match(WEBHOOK_ROUTE);
  if (hook) return webhookDenial(method, hook[1]!, hook[2] ?? "", scope);
  if (method === "GET" && WEBHOOK_LISTS.test(route)) return "reading webhooks";
  if (COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === method && pattern.test(route))) return null;

  const powers = scope.powers?.() ?? [];
  const member = method === "PATCH" ? route.match(MEMBER_EDIT) : null;
  if (member) return memberEditDenial(member[1]!, request.body, scope.heraldId, powers);
  const opened = powerFor(method, route, powers);
  if (opened) return targetDenial(opened.power, opened.named, scope);
  return `${method} ${shownRoute(route)}`;
}

/**
 * The power that would let a refused call through, were the courtier granted it as well, if one would: its refusal names
 * it, as the monarch may grant it. Asked of the whole call, so a power is named only where it would really let it through
 * (never for kicking the monarch, say, nor for a member edit that changes more than it opens).
 */
function powerWanted(request: CourtierRequest, scope: CourtierScope): Power | undefined {
  const granted = scope.powers?.() ?? [];
  return POWERS.find(
    (power) => !granted.includes(power) && courtierDenial(request, { ...scope, powers: () => [...granted, power] }) === null,
  );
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
 * everyone (whether a channel is blocked, whether a webhook is Herald's) as for a courtier (whom their powers act on).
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

/**
 * Why a request is refused whose body would reach Discord other than as the guards read it, or null if none would: one sent
 * as given (passThroughBody), or one naming payload_json, which a body sent as form fields (appendToFormData, with files)
 * would hand Discord as the whole of what it reads. discord.js puts neither in a body: @discordjs/rest builds payload_json
 * itself, from the body.
 */
function unreadBody({ body, passThroughBody }: GuardedRequest): string | null {
  if (passThroughBody) return "its body would be sent as given (passThroughBody), which Herald can't read. Send it as discord.js does.";
  if (body && typeof body === "object" && Object.hasOwn(body, "payload_json"))
    return "its body names payload_json, which Discord could read in place of the body Herald checks. Send the body as discord.js does.";
  return null;
}

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist and the powers granted them, and no request from anyone may touch a blocked channel (a post
 * through one of Herald's `webhooks` counts as a post in its channel), use a route that wouldn't reach Discord as
 * written, or send a body unread. All discord.js calls go through `queueRequest`. `heraldId` and `applicationId` are
 * Herald's user and application ids, once it's logged in. `powersOf` gives the keys of the powers granted a courtier, as
 * stored, and is asked on each of their calls the allowlist doesn't open, so a grant or revoke holds from their next
 * call, in a decree or task already running too. A refusal a power would have let through names that power.
 */
export function installRestGuard(
  rest: object,
  opts: {
    heraldId?: () => string | undefined;
    isBlockedChannel?: IsBlocked;
    webhooks?: HeraldWebhooks;
    applicationId?: () => string | undefined;
    monarchId?: string;
    powersOf?: (courtierId: string) => readonly string[];
    heraldMayHaveRole?: (guildId: string, roleId: string) => boolean;
    isGuildChannel?: (channelId: string) => boolean;
  } = {},
): void {
  const proto = Object.getPrototypeOf(rest);
  patchOnce(proto, "__heraldGuarded", () =>
    wrapMethod(proto, "queueRequest", function (this: unknown, original: (request: CourtierRequest) => Promise<unknown>, request) {
      if (!routeAsWritten(request.fullRoute)) return Promise.reject(new RouteRefusedError(request.fullRoute));
      const unread = unreadBody(request);
      if (unread) return Promise.reject(new RouteRefusedError(request.fullRoute, unread));
      const blocked = opts.isBlockedChannel ? blockedChannelIn(request, opts.isBlockedChannel, opts.webhooks) : null;
      if (blocked) return Promise.reject(new ChannelBlockedError(blocked));
      const courtier = acting.getStore();
      if (!isCourtier(courtier)) return original.call(this, request);
      let granted: readonly Power[] | undefined;
      const scope: CourtierScope = {
        heraldId: opts.heraldId?.(),
        webhooks: opts.webhooks,
        applicationId: opts.applicationId?.(),
        powers: () => (granted ??= grantedPowers(opts.powersOf?.(courtier.id) ?? [])),
        monarchId: opts.monarchId,
        heraldMayHaveRole: opts.heraldMayHaveRole,
        isGuildChannel: opts.isGuildChannel,
      };
      const denial = courtierDenial(request, scope);
      if (denial) return Promise.reject(new CourtierForbiddenError(denial, powerWanted(request, scope)?.key));
      return original.call(this, request);
    }),
  );
}
