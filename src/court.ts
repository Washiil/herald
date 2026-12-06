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
 * its own messages, and open DMs. Everything else (kicks, bans, deletes, nicknames, roles, channel
 * and server edits, permissions, webhooks...) is refused.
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

export function courtierMayCall(method: string, route: string): boolean {
  const m = method.toUpperCase();
  return COURTIER_ALLOWED.some(([allowed, pattern]) => allowed === m && pattern.test(route));
}

/**
 * Patches discord.js's REST layer so every API request made while a courtier is acting is checked
 * against the allowlist. All discord.js calls go through `queueRequest`.
 */
export function installRestGuard(rest: object): void {
  const proto = Object.getPrototypeOf(rest) as {
    queueRequest: (request: { method: string; fullRoute: string }) => Promise<unknown>;
    __heraldGuarded?: boolean;
  };
  if (proto.__heraldGuarded) return;
  const original = proto.queueRequest;
  proto.queueRequest = function (this: unknown, request) {
    const who = acting.getStore();
    if (who?.role === "courtier" && !courtierMayCall(request.method, request.fullRoute)) {
      return Promise.reject(new CourtierForbiddenError(`${request.method} ${request.fullRoute}`));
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
