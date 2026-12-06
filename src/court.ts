import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "bun:sqlite";

/** Who a decree, order or task is acting for. */
export interface Requester {
  id: string;
  role: "monarch" | "courtier";
  name: string;
}

/**
 * Tracks who the code running right now acts for. It follows awaits and timers, and task event
 * handlers are run inside it explicitly, so the guards below always know whose code is calling.
 */
export const acting = new AsyncLocalStorage<Requester>();

export class CourtierForbiddenError extends Error {
  constructor(what: string) {
    super(`Courtiers may not do that (${what}). Only the monarch may.`);
    this.name = "CourtierForbiddenError";
  }
}

const SNOWFLAKE = String.raw`\d+`;
const MESSAGE = `/channels/${SNOWFLAKE}/messages/${SNOWFLAKE}`;

/**
 * Discord API calls a courtier's code may make: read anything, post, reply, react, edit or thread
 * its own messages, and open DMs. Member edits are handled separately (nicknames, timeouts, voice).
 * Everything else (kicks, bans, deletes, roles, channel and server edits, permissions, webhooks...)
 * is refused.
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
/**
 * The member fields a courtier may change: nickname, timeout, and voice (server mute, deafen, move or
 * disconnect). Roles and flags stay with the monarch. discord.js's timeout() sends the camelCase key
 * alongside the API one (Discord ignores it), so both are accepted.
 */
const COURTIER_MEMBER_FIELDS = new Set(["nick", "communication_disabled_until", "communicationDisabledUntil", "mute", "deaf", "channel_id"]);

export interface CourtierRequest {
  method: string;
  fullRoute: string;
  body?: unknown;
}

/** Members a courtier may never edit, by user id, with how to name them in the refusal. */
export type ProtectedMembers = Readonly<Record<string, string>>;

/**
 * Returns why a courtier may not make this request, or null if they may.
 * Herald itself (`@me`) and `protectedMembers` (the monarch, Herald's own id) can never be edited.
 */
export function courtierDenial(request: CourtierRequest, protectedMembers: ProtectedMembers = {}): string | null {
  const method = request.method.toUpperCase();
  const route = request.fullRoute;
  if (COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === method && pattern.test(route))) return null;

  const member = method === "PATCH" ? route.match(MEMBER_EDIT) : null;
  if (member) {
    const target = member[1]!;
    if (target === "@me" || target === "%40me") return "changing Herald";
    if (protectedMembers[target]) return `changing ${protectedMembers[target]}`;
    const body = request.body;
    // Keys set to undefined are dropped by JSON.stringify, so they never reach Discord.
    const fields =
      body && typeof body === "object" && !Array.isArray(body)
        ? Object.entries(body).filter(([, v]) => v !== undefined).map(([k]) => k)
        : null;
    if (fields?.length && fields.every((f) => COURTIER_MEMBER_FIELDS.has(f))) return null;
    return "changing a member's roles or anything but their nickname, timeout or voice state";
  }
  return `${method} ${route}`;
}

export function courtierMayCall(method: string, route: string, body?: unknown, protectedMembers: ProtectedMembers = {}): boolean {
  return courtierDenial({ method, fullRoute: route, body }, protectedMembers) === null;
}

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist. All discord.js calls go through `queueRequest`.
 */
export function installRestGuard(rest: object, opts: { protectedMembers?: () => ProtectedMembers } = {}): void {
  const proto = Object.getPrototypeOf(rest) as {
    queueRequest: (request: CourtierRequest) => Promise<unknown>;
    __heraldGuarded?: boolean;
  };
  if (proto.__heraldGuarded) return;
  const original = proto.queueRequest;
  proto.queueRequest = function (this: unknown, request) {
    const who = acting.getStore();
    if (who?.role === "courtier") {
      const denial = courtierDenial(request, opts.protectedMembers?.() ?? {});
      if (denial) return Promise.reject(new CourtierForbiddenError(denial));
    }
    return original.call(this, request);
  };
  proto.__heraldGuarded = true;
}

const CORE_TABLE = /\b(tasks|commands|kv|usage|courtiers|orders)\b/i;
const FORBIDDEN_SQL = /\b(drop|alter|attach|detach|pragma|vacuum)\b/i;

/** Rejects SQL that touches Herald's own tables or changes schema. */
export function checkCourtierSql(sql: string): void {
  if (CORE_TABLE.test(sql)) throw new CourtierForbiddenError("touching Herald's own tables");
  if (FORBIDDEN_SQL.test(sql)) throw new CourtierForbiddenError("dropping, altering or attaching databases");
}

/** The database as a courtier's code sees it: x_ tables only, no schema changes. */
export function courtierDb(db: Database): Database {
  const checked = new Set(["query", "prepare", "exec", "run"]);
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop === "string" && checked.has(prop) && typeof value === "function") {
        return (sql: string, ...rest: unknown[]) => {
          checkCourtierSql(String(sql));
          return (value as (...a: unknown[]) => unknown).call(target, sql, ...rest);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
