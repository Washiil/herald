/**
 * Keeps the async context of callbacks that code registers where Bun would drop it. Herald knows whose code is running
 * (court/requester.ts, util/log.ts, runtime/tasks/chain.ts) by AsyncLocalStorage, which follows awaits, timers and
 * promises, but which Bun doesn't carry into an EventTarget's listeners: an AbortSignal's "abort" (AbortSignal.timeout,
 * AbortSignal.any, an abort from elsewhere), a MessagePort's, a BroadcastChannel's or a Worker's "message", an event
 * dispatched from outside, nor into a FinalizationRegistry's cleanup or a PerformanceObserver's callback. A callback run
 * there would be no one's: no
 * courtier limits, no decree chain, and a fake message from it would pass for Discord's own. So a callback registered
 * while someone's work runs (inWork) is bound to that work's context, whoever calls it; one registered outside it
 * (Herald's own, discord.js's, Bun's) is left exactly as it is. A regression test (context-guard.test.ts) probes each
 * such API on the running Bun and fails if a new one drops the context.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { inWork } from "../runtime/tasks/chain.ts";

/** `fn`, run in the async context it's bound in (every store, Herald's and others'), whoever calls it and with its `this`. */
export function bound<F extends (this: any, ...args: any[]) => any>(fn: F): F {
  const snapshot = AsyncLocalStorage.snapshot();
  return function (this: unknown, ...args: unknown[]) {
    return snapshot(() => fn.apply(this, args));
  } as F;
}

/** An EventTarget listener: a function, or an object whose handleEvent is called. */
type Listener = ((this: unknown, event: unknown) => unknown) | { handleEvent(event: unknown): unknown };

/** add/removeEventListener's third argument, read once into plain values. */
interface ListenerOptions {
  capture: boolean;
  once?: boolean;
  passive?: boolean;
  signal?: AbortSignal;
}

/**
 * Each listener's wrappers, by target, then by type and capture: one wrapper each, so adding the same listener twice is
 * still once (as the spec has it), and removing it finds its wrapper. Weak, so nothing here keeps a listener alive.
 */
const WRAPPERS = new WeakMap<object, WeakMap<object, Map<string, (event: unknown) => unknown>>>();

function isListener(value: unknown): value is Listener {
  return typeof value === "function" || (typeof value === "object" && value !== null);
}

/** `options` read once, each of capture, once, passive and signal (a getter of the code's runs here, as the caller). */
function optionsOf(options: unknown): ListenerOptions {
  if (typeof options !== "object" || options === null) return { capture: !!options };
  const { capture, once, passive, signal } = options as Record<string, unknown>;
  const read: ListenerOptions = { capture: !!capture };
  if (once !== undefined) read.once = !!once;
  if (passive !== undefined) read.passive = !!passive;
  if (signal !== undefined) read.signal = signal as AbortSignal;
  return read;
}

const keyOf = (type: unknown, capture: boolean) => `${String(type)}|${capture}`;

/** addEventListener's or removeEventListener's shape, loosely. */
type ListenerMethod = (this: unknown, type: unknown, listener: unknown, options?: unknown) => unknown;

/**
 * addEventListener and removeEventListener that bind a listener registered during someone's work (see the top). `target`
 * is what the listener is on: `this`, or for the global functions, the global object.
 */
function guardedListeners(addMethod: unknown, removeMethod: unknown, targetOf: (self: unknown) => unknown) {
  const add = addMethod as ListenerMethod;
  const remove = removeMethod as ListenerMethod;
  return {
    addEventListener(this: unknown, type: unknown, listener: unknown, options?: unknown) {
      const target = targetOf(this);
      if (!inWork() || !isListener(listener) || typeof target !== "object" || target === null)
        return add.call(this, type, listener, options);
      const read = optionsOf(options);
      if (read.signal?.aborted) return add.call(this, type, listener, read); // never added: nothing to keep
      const key = keyOf(type, read.capture);
      const byTarget = WRAPPERS.get(listener) ?? new WeakMap();
      WRAPPERS.set(listener, byTarget);
      const keyed = byTarget.get(target) ?? new Map();
      byTarget.set(target, keyed);
      let wrapper = keyed.get(key);
      if (!wrapper) {
        // handleEvent is looked up as the event comes, as the spec has it, in the context the listener was added in.
        const call = bound(function (this: unknown, event: unknown) {
          return typeof listener === "function" ? listener.call(this, event) : listener.handleEvent(event);
        });
        const made = function (this: unknown, event: unknown) {
          if (read.once) keyed.delete(key);
          return call.call(this, event);
        };
        keyed.set(key, made);
        if (read.signal) add.call(read.signal, "abort", () => keyed.delete(key), { once: true });
        wrapper = made;
      }
      return add.call(this, type, wrapper, read);
    },
    removeEventListener(this: unknown, type: unknown, listener: unknown, options?: unknown) {
      const target = targetOf(this);
      if (!isListener(listener) || typeof target !== "object" || target === null) return remove.call(this, type, listener, options);
      const capture = typeof options === "object" && options !== null ? !!(options as { capture?: unknown }).capture : !!options;
      const keyed = WRAPPERS.get(listener)?.get(target);
      const wrapper = keyed?.get(keyOf(type, capture));
      if (!wrapper) return remove.call(this, type, listener, options);
      keyed!.delete(keyOf(type, capture));
      return remove.call(this, type, wrapper, { capture });
    },
  };
}

/** The listener each wrapped `on…` handler was set to, so reading the property gives back what code set. */
const ORIGINAL_HANDLERS = new WeakMap<object, unknown>();

/** Wraps an `on…` handler accessor (onabort, onmessage...) of `proto` so a handler set during someone's work is bound. */
function guardHandlerProperty(proto: object, key: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(proto, key);
  if (!descriptor?.get || !descriptor.set || !descriptor.configurable) return false;
  const { get, set } = descriptor;
  Object.defineProperty(proto, key, {
    ...descriptor,
    get(this: unknown) {
      const handler = get.call(this);
      return (typeof handler === "function" && ORIGINAL_HANDLERS.get(handler)) || handler;
    },
    set(this: unknown, value: unknown) {
      if (typeof value !== "function" || !inWork()) return set.call(this, value);
      const wrapper = bound(value as (...args: unknown[]) => unknown);
      ORIGINAL_HANDLERS.set(wrapper, value);
      return set.call(this, wrapper);
    },
  });
  return true;
}

/** The global classes that are EventTargets (AbortSignal, MessagePort, BroadcastChannel, Worker, WebSocket...). */
export function eventTargetClasses(scope: object = globalThis): [string, { prototype: object }][] {
  return Object.getOwnPropertyNames(scope).flatMap((name) => {
    const value = (scope as Record<string, unknown>)[name];
    if (typeof value !== "function" || !value.prototype) return [];
    return value === EventTarget || value.prototype instanceof EventTarget ? [[name, value as { prototype: object }]] : [];
  });
}

/** The `on…` handler properties the guard wraps, as "Class.onx", once installed. */
export const GUARDED_HANDLERS: string[] = [];

/** Global classes whose first argument is a callback they call later, with no context: bound as they're made. */
export const CALLBACK_CLASSES = ["FinalizationRegistry", "PerformanceObserver"] as const;

/** Replaces global class `name` with one that binds the callback it's made with during someone's work (see the top). */
function guardCallbackClass(scope: Record<string, any>, name: string): void {
  const Native = scope[name] as new (callback: unknown, ...rest: unknown[]) => object;
  if (typeof Native !== "function") return;
  const Guarded = class extends Native {
    constructor(callback: unknown, ...rest: unknown[]) {
      super(typeof callback === "function" && inWork() ? bound(callback as (...args: unknown[]) => unknown) : callback, ...rest);
    }
  };
  Object.defineProperty(Guarded, "name", { value: name });
  scope[name] = Guarded;
}

/**
 * Installs the guard, once: EventTarget's addEventListener and removeEventListener (every EventTarget's, none overrides
 * them), the global ones, the `on…` handler properties of every global EventTarget class, and the callbacks of the
 * global classes that take one (CALLBACK_CLASSES).
 */
export function installContextGuard(): void {
  const proto = EventTarget.prototype as EventTarget & { __heraldContextGuarded?: boolean };
  if (Object.hasOwn(proto, "__heraldContextGuarded")) return;
  const scope = globalThis as unknown as Record<string, any>;
  for (const [key, fn] of Object.entries(guardedListeners(proto.addEventListener, proto.removeEventListener, (self) => self)))
    Object.defineProperty(proto, key, { value: fn, writable: true, configurable: true, enumerable: false });
  // The global add/removeEventListener aren't EventTarget's: called bare, their target is the global object.
  if (typeof scope.addEventListener === "function" && typeof scope.removeEventListener === "function") {
    const globals = guardedListeners(scope.addEventListener, scope.removeEventListener, (self) => self ?? globalThis);
    scope.addEventListener = globals.addEventListener;
    scope.removeEventListener = globals.removeEventListener;
  }
  for (const [name, cls] of eventTargetClasses()) {
    for (const key of Object.getOwnPropertyNames(cls.prototype)) {
      if (/^on[a-z]/.test(key) && guardHandlerProperty(cls.prototype, key)) GUARDED_HANDLERS.push(`${name}.${key}`);
    }
  }
  for (const name of CALLBACK_CLASSES) guardCallbackClass(scope, name);
  Object.defineProperty(proto, "__heraldContextGuarded", { value: true });
}
