import { EventEmitter } from "node:events";
import { inWork } from "../runtime/tasks/chain.ts";
import { bound, installContextGuard } from "./context-guard.ts";

type Listener = ((...args: unknown[]) => unknown) & { listener?: Listener };

/** Marks a wrapper with the function it was registered for, so removing that function finds the wrapper. */
const WRAPPED = Symbol("heraldWrapped");
type Wrapper = Listener & { [WRAPPED]: Listener };

/** Node's emitters: `once` and `prependOnceListener` register through these, so they're covered too. */
const REGISTER = ["on", "addListener", "prependListener"] as const;
/**
 * Every way to register, for emitters whose methods don't call each other (process's, discord.js's REST and gateway
 * managers' AsyncEventEmitter): a listener met twice (on calling addListener) is bound once.
 */
export const EVERY_REGISTER = ["on", "addListener", "once", "prependListener", "prependOnceListener"] as const;
const REMOVE = ["off", "removeListener"] as const;

/** The prototype of `emitter` that holds its `on`: what a listener guard patches for an emitter of its own kind. */
export function emitterPrototype(emitter: object): object {
  let proto = Object.getPrototypeOf(emitter);
  while (proto && !Object.hasOwn(proto, "on")) proto = Object.getPrototypeOf(proto);
  if (!proto) throw new Error("Not an event emitter.");
  return proto;
}

/**
 * `listener` bound to the context it's registered in, if that's someone's work (inWork): every store, so a courtier's runs
 * as them, and a decree's or task's in its scope and chain, whoever fires the event. `.listener` lets `off(original)` and
 * `listeners()` see the original. Anything registered outside someone's work, and a wrapper already made, is left as it is.
 */
function bindToWork(listener: Listener): Listener {
  if (typeof listener !== "function" || !inWork() || (listener as Partial<Wrapper>)[WRAPPED]) return listener;
  const wrapper = bound(listener) as Wrapper;
  wrapper[WRAPPED] = listener;
  wrapper.listener = listener.listener ?? listener;
  return wrapper;
}

/**
 * Patches an emitter class (Node's EventEmitter by default) so a listener registered during someone's work keeps running
 * in that work's context. Async context follows awaits and timers but not event listeners: Discord fires them from
 * outside any context, so without this a courtier's `ctx.client.on(...)` or message collector would run unguarded, and a
 * decree's would be no one's (a fake message from it would pass for Discord's own). The Discord client and collectors
 * are EventEmitters, so this covers both; `register` names the methods to patch for emitters of another kind.
 */
export function installListenerGuard(proto: object = EventEmitter.prototype, register: readonly string[] = REGISTER): void {
  const target = proto as Record<string, (...args: any[]) => unknown> & { __heraldListenersGuarded?: boolean };
  if (Object.hasOwn(target, "__heraldListenersGuarded")) return;
  for (const name of register) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = function (this: unknown, event: string | symbol, listener: Listener) {
      return original.call(this, event, bindToWork(listener));
    };
  }
  for (const name of REMOVE) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = function (this: EventEmitter, event: string | symbol, listener: Listener) {
      // A wrapper, or a once-wrapper of the emitter's own around one: whichever holds the original.
      const candidates = this.rawListeners(event).flatMap((l) => [l, (l as Listener).listener]);
      const wrapper = candidates.find((l) => (l as Partial<Wrapper> | undefined)?.[WRAPPED] === listener);
      return original.call(this, event, wrapper ?? listener);
    };
  }
  Object.defineProperty(target, "__heraldListenersGuarded", { value: true });
}

/**
 * Every guard on the callbacks code registers, as Herald installs them: listeners on Node's emitters (the client,
 * collectors), on the process's, and on `emitters` of other kinds code can reach (discord.js's REST manager), and what
 * Bun calls with no context at all (context-guard.ts).
 */
export function installCallbackGuards(...emitters: object[]): void {
  installListenerGuard();
  installListenerGuard(emitterPrototype(process), EVERY_REGISTER);
  for (const emitter of emitters) installListenerGuard(emitterPrototype(emitter), EVERY_REGISTER);
  installContextGuard();
}
