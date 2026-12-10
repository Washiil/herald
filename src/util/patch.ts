/**
 * Herald's patches on what it doesn't own (discord.js's classes and client, Node's and Bun's): each goes on once,
 * however often it's installed (tests build many Heralds), and their order is bot/hooks.ts's to keep.
 */

/**
 * Runs `install` unless it has run for `target` already. The mark is `target`'s own, non-enumerable property `flag`: a
 * subclass's prototype, which inherits it, still gets a patch of its own.
 */
export function patchOnce(target: object, flag: string, install: () => void): void {
  if (Object.hasOwn(target, flag)) return;
  install();
  Object.defineProperty(target, flag, { value: true });
}

/**
 * Replaces method `name` of `target` with `replacement`, which is called with the call's `this` and gets the method it
 * replaces (own or inherited) before the call's arguments. Assigned, so the property keeps its other attributes. Does
 * nothing if there's no such method.
 */
export function wrapMethod<A extends unknown[], R>(
  target: object,
  name: string,
  replacement: (this: any, original: (...args: A) => R, ...args: A) => R,
): void {
  const methods = target as Record<string, unknown>;
  const original = methods[name];
  if (typeof original !== "function") return;
  methods[name] = function (this: unknown, ...args: A) {
    return replacement.call(this, original as (...args: A) => R, ...args);
  };
}
