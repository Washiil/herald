/**
 * Herald's connection to Discord is Herald's own: no decree's or task's code may log it out (client.destroy, or
 * disposing of the client), log in again (client.login), nor take the gateway down or connect it again (client.ws.destroy,
 * client.ws.connect). Code could otherwise take Herald offline until a restart, or connect the gateway from inside its own
 * async context, so that every event after would seem to come from that code (and Herald would obey no command). Herald's
 * startup and shutdown go through connect and disconnect, the only callers these are let through for, and the gateway
 * always connects outside every context. Like the other guards, it holds discord.js's own methods, not its internals.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { Client, WebSocketManager } from "discord.js";
import { outsideWork } from "../runtime/tasks/chain.ts";

export class ConnectionGuardedError extends Error {
  constructor(what: string) {
    super(`Herald's connection to Discord is its own: code may not ${what}.`);
    this.name = "ConnectionGuardedError";
  }
}

/** Set only while Herald's own connect or disconnect runs, and in what they await. */
const own = new AsyncLocalStorage<true>();

/** What a connection method of a client does, for the refusal. */
const WHAT: Record<string, string> = {
  login: "log Herald in again",
  destroy: "log Herald out",
  connect: "connect Herald's gateway again",
};

/**
 * Patches method `name` of `proto` so only Herald's connect and disconnect may call it (and what they call in turn); `run`
 * runs the original. Anything else gets a rejected promise, as the methods are async.
 */
function ownOnly(proto: object, name: string, run: <T>(fn: () => T) => T = (fn) => fn()): void {
  const target = proto as Record<string, (...args: unknown[]) => unknown>;
  const original = target[name];
  if (typeof original !== "function") return;
  target[name] = function (this: unknown, ...args: unknown[]) {
    if (own.getStore() !== true) return Promise.reject(new ConnectionGuardedError(WHAT[name] ?? "take Herald's gateway down"));
    return run(() => original.apply(this, args));
  };
}

/**
 * Installs the guard, once, on discord.js's Client and gateway manager (or the classes given, for tests). The gateway's
 * connect runs outside every context, Herald's own mark included, so the socket it opens inherits none.
 */
export function installConnectionGuard(client: { prototype: object } = Client, gateway: { prototype: object } = WebSocketManager): void {
  const marked = client.prototype as { __heraldConnectionGuarded?: boolean };
  if (Object.hasOwn(marked, "__heraldConnectionGuarded")) return;
  ownOnly(client.prototype, "login");
  ownOnly(client.prototype, "destroy");
  ownOnly(gateway.prototype, "connect", (fn) => own.exit(() => outsideWork(fn)));
  ownOnly(gateway.prototype, "destroy");
  Object.defineProperty(marked, "__heraldConnectionGuarded", { value: true });
}

/** Herald's startup: logs `client` in, outside every context, so its gateway inherits none. */
export function connect(client: { login(token: string): Promise<unknown> }, token: string): Promise<unknown> {
  return outsideWork(() => own.run(true, () => client.login(token)));
}

/** Herald's shutdown: logs `client` out and closes its gateway. */
export function disconnect(client: { destroy(): unknown }): Promise<unknown> {
  return outsideWork(() => own.run(true, async () => client.destroy()));
}
