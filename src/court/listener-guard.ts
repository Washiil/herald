import { EventEmitter } from "node:events";
import { acting, isCourtier } from "./requester.ts";

type Listener = ((...args: unknown[]) => unknown) & { listener?: Listener };

/** Marks a wrapper with the function it was registered for, so removing that function finds the wrapper. */
const WRAPPED = Symbol("heraldWrapped");
type Wrapper = Listener & { [WRAPPED]: Listener };

/** `once` and `prependOnceListener` register through these, so they're covered too. */
const REGISTER = ["on", "addListener", "prependListener"] as const;
const REMOVE = ["off", "removeListener"] as const;

/** Runs `listener` as `requester` whenever it fires. `.listener` lets `off(original)` and `listeners()` see the original. */
function bindToRequester(listener: Listener): Listener {
  const requester = acting.getStore();
  if (!isCourtier(requester)) return listener;
  const wrapper = function (this: unknown, ...args: unknown[]) {
    return acting.run(requester!, () => listener.apply(this, args));
  } as Wrapper;
  wrapper[WRAPPED] = listener;
  wrapper.listener = listener.listener ?? listener;
  return wrapper;
}

/**
 * Patches EventEmitter so a listener registered while a courtier is acting keeps running as that courtier.
 * Async context follows awaits and timers but not event listeners: Discord fires them from outside any
 * context, so without this a courtier's `ctx.client.on(...)` or message collector would run unguarded.
 * The Discord client and collectors are EventEmitters, so this covers both.
 */
export function installListenerGuard(proto: object = EventEmitter.prototype): void {
  const target = proto as Record<string, (...args: any[]) => unknown> & { __heraldListenersGuarded?: boolean };
  if (Object.hasOwn(target, "__heraldListenersGuarded")) return;
  for (const name of REGISTER) {
    const original = target[name]!;
    target[name] = function (this: unknown, event: string | symbol, listener: Listener) {
      return original.call(this, event, bindToRequester(listener));
    };
  }
  for (const name of REMOVE) {
    const original = target[name]!;
    target[name] = function (this: EventEmitter, event: string | symbol, listener: Listener) {
      const wrapper = this.rawListeners(event).find((l) => (l as Partial<Wrapper>)[WRAPPED] === listener);
      return original.call(this, event, wrapper ?? listener);
    };
  }
  target.__heraldListenersGuarded = true;
}
