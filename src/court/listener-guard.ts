import { EventEmitter } from "node:events";
import { inWork, outsideWork } from "../runtime/tasks/chain.ts";
import { logger, logUncaught, workScope } from "../util/log.ts";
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

/**
 * Herald's own listeners (its router, its logs, every task's): kept when code removes all of an emitter's listeners, and
 * never removed by code that got hold of one (client.listeners hands them out). Only releaseListener removes one. Weak, so
 * a listener let go is forgotten.
 */
const KEPT = new WeakSet<object>();

export class KeptListenerError extends Error {
  constructor(event: string | symbol) {
    super(`That ${String(event)} listener is Herald's own: code may not remove it.`);
    this.name = "KeptListenerError";
  }
}

/** Something to listen on: an emitter, as far as Herald's own listeners need. */
interface Listenable {
  on(event: string | symbol, listener: (...args: any[]) => unknown): unknown;
  off(event: string | symbol, listener: (...args: any[]) => unknown): unknown;
}

/**
 * Registers Herald's own listener: outside anyone's work (so the guard leaves it as it is, and it takes its context from
 * whatever fires it), and kept (see KEPT) until releaseListener removes it.
 */
export function listenAsHerald<F extends (...args: any[]) => unknown>(emitter: Listenable, event: string | symbol, listener: F): F {
  KEPT.add(listener);
  outsideWork(() => emitter.on(event, listener));
  return listener;
}

/** Removes Herald's own listener, registered with listenAsHerald. */
export function releaseListener(emitter: Listenable, event: string | symbol, listener: (...args: any[]) => unknown): void {
  KEPT.delete(listener);
  emitter.off(event, listener);
}

/** The prototype of `emitter` that holds its `on`: what a listener guard patches for an emitter of its own kind. */
export function emitterPrototype(emitter: object): object {
  let proto = Object.getPrototypeOf(emitter);
  while (proto && !Object.hasOwn(proto, "on")) proto = Object.getPrototypeOf(proto);
  if (!proto) throw new Error("Not an event emitter.");
  return proto;
}

/** How many throws of one listener are logged; after them, one line says the rest aren't, so a busy event can't fill the log. */
const LOGGED_THROWS = 3;

/** An event's name for a log line, made where it's registered: a string quoted (its first 64 characters), else its kind. */
function eventName(event: unknown): string {
  return typeof event === "string" ? JSON.stringify(event.slice(0, 64)) : `a ${typeof event}`;
}

/**
 * `listener` bound to the context it's registered in, if that's someone's work (inWork): every store, so a courtier's runs
 * as them, and a decree's or task's in its scope and chain, whoever fires the event. If it throws, that's caught and
 * logged (inertly, under that work's scope, its first LOGGED_THROWS throws), so one bad listener of the code's can't stop
 * the event's other listeners: an emitter calls them in turn and stops at the first throw. (One that returns a promise which rejects goes, as before,
 * to the process's unhandled rejections, which Herald logs inertly; it stops nothing.) `.listener` lets `off(original)`
 * and `listeners()` see the original. Anything registered outside someone's work (Herald's own, discord.js's), and a
 * wrapper already made, is left as it is.
 */
function bindToWork(listener: Listener, event: unknown): Listener {
  if (typeof listener !== "function" || !inWork() || (listener as Partial<Wrapper>)[WRAPPED]) return listener;
  const call = bound(listener);
  const scope = workScope.getStore();
  const what = `A ${eventName(event)} listener threw (the event's other listeners still heard it)`;
  let throws = 0;
  const wrapper = function (this: unknown, ...args: unknown[]) {
    try {
      return call.apply(this, args);
    } catch (err) {
      throws++;
      if (throws <= LOGGED_THROWS) logUncaught(what, err, scope);
      if (throws === LOGGED_THROWS) logger(scope).error(`${what} ${LOGGED_THROWS} times: further throws of it aren't logged.`);
      return undefined;
    }
  } as Wrapper;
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
      return original.call(this, event, bindToWork(listener, event));
    };
  }
  for (const name of REMOVE) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = function (this: EventEmitter, event: string | symbol, listener: Listener) {
      if (KEPT.has(listener)) throw new KeptListenerError(event);
      // A wrapper, or a once-wrapper of the emitter's own around one: whichever holds the original.
      const candidates = this.rawListeners(event).flatMap((l) => [l, (l as Listener).listener]);
      const wrapper = candidates.find((l) => (l as Partial<Wrapper> | undefined)?.[WRAPPED] === listener);
      return original.call(this, event, wrapper ?? listener);
    };
  }
  keepOnRemoveAll(target);
  Object.defineProperty(target, "__heraldListenersGuarded", { value: true });
}

/**
 * Patches `removeAllListeners` of `proto` so it removes every listener but Herald's own (KEPT): code "cleaning up" with
 * client.removeAllListeners("messageCreate"), or with no event at all, removes its own and leaves Herald's router, logs and
 * tasks hearing. An emitter with none of Herald's is left to the original.
 */
function keepOnRemoveAll(proto: Record<string, (...args: any[]) => unknown>): void {
  const original = proto.removeAllListeners;
  if (!Object.hasOwn(proto, "removeAllListeners") || typeof original !== "function") return; // (an inherited one is patched where it's own)
  proto.removeAllListeners = function (this: EventEmitter, ...args: [event?: string | symbol]) {
    if (typeof this.eventNames !== "function") return original.apply(this, args);
    const events = args.length ? [args[0]!] : this.eventNames();
    const kept = events.some((event) => this.rawListeners(event).some((l) => KEPT.has(l)));
    if (!kept) return original.apply(this, args);
    for (const event of events) for (const l of this.rawListeners(event)) if (!KEPT.has(l)) this.removeListener(event, l as Listener);
    return this;
  };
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
