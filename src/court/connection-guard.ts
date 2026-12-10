/**
 * Herald's connection to Discord is Herald's own: no decree's or task's code may log it out (client.destroy, or
 * disposing of the client), log in again (client.login), nor take the gateway down or connect it again (client.ws.destroy,
 * client.ws.connect). Code could otherwise take Herald offline until a restart, or connect the gateway from inside its own
 * async context, so that every event after would seem to come from that code (and Herald would obey no command). Herald's
 * startup and shutdown go through connect and disconnect, the only callers these are let through for, and the gateway
 * always connects outside every context. Its REST token is Herald's too: no one's work may change it (client.rest.setToken),
 * which would break every call Herald makes. Like the other guards, it holds discord.js's own methods, not its internals.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { Client, REST, WebSocketManager } from "discord.js";
import { patchOnce, wrapMethod } from "../util/patch.ts";
import { inWork, outsideWork } from "./work.ts";

export class ConnectionGuardedError extends Error {
  constructor(what: string) {
    super(`Herald's connection to Discord is its own: code may not ${what}.`);
    this.name = "ConnectionGuardedError";
  }
}

/** Set only while Herald's own connect or disconnect runs, and in what they await. */
const own = new AsyncLocalStorage<true>();

/**
 * Patches method `name` of `proto` so only Herald's connect and disconnect may call it (and what they call in turn); `run`
 * runs the original. Anything else gets a rejected promise, as the methods are async, saying it may not do `what`.
 */
function ownOnly(proto: object, name: string, what: string, run: <T>(fn: () => T) => T = (fn) => fn()): void {
  wrapMethod(proto, name, function (this: unknown, original: (...args: unknown[]) => unknown, ...args: unknown[]) {
    if (own.getStore() !== true) return Promise.reject(new ConnectionGuardedError(what));
    return run(() => original.apply(this, args));
  });
}

/**
 * Patches `setToken` of `rest`'s prototype so no one's work may call it (inWork): generated code, and every callback it
 * registers, runs in work (see listener-guard.ts and context-guard.ts). Herald's own code outside it may: its connect and
 * disconnect, whose login and logout set the token, run outside all work, and tests set their fakes' tokens.
 */
function guardToken(rest: { prototype: object }): void {
  patchOnce(rest.prototype, "__heraldTokenGuarded", () =>
    wrapMethod(rest.prototype, "setToken", function (this: unknown, original: (...args: unknown[]) => unknown, ...args: unknown[]) {
      if (inWork()) throw new ConnectionGuardedError("change Herald's REST token");
      return original.apply(this, args);
    }),
  );
}

/**
 * Installs the guard, once, on discord.js's Client, gateway manager and REST manager (or the classes given, for tests).
 * The gateway's connect runs outside every context, Herald's own mark included, so the socket it opens inherits none.
 */
export function installConnectionGuard(
  client: { prototype: object } = Client,
  gateway: { prototype: object } = WebSocketManager,
  rest: { prototype: object } = REST,
): void {
  guardToken(rest);
  patchOnce(client.prototype, "__heraldConnectionGuarded", () => {
    ownOnly(client.prototype, "login", "log Herald in again");
    ownOnly(client.prototype, "destroy", "log Herald out");
    ownOnly(gateway.prototype, "connect", "connect Herald's gateway again", (fn) => own.exit(() => outsideWork(fn)));
    ownOnly(gateway.prototype, "destroy", "take Herald's gateway down");
  });
}

/** Herald's startup: logs `client` in, outside every context, so its gateway inherits none. */
export function connect(client: { login(token: string): Promise<unknown> }, token: string): Promise<unknown> {
  return outsideWork(() => own.run(true, () => client.login(token)));
}

/** Herald's shutdown: logs `client` out and closes its gateway. */
export function disconnect(client: { destroy(): unknown }): Promise<unknown> {
  return outsideWork(() => own.run(true, async () => client.destroy()));
}
