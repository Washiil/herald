import { expect, test } from "bun:test";
import { REST } from "discord.js";
import { workScope } from "../util/log.ts";
import { PROBES, runProbes, type Seen } from "./context-probes.test-fixture.ts";
import {
  acting,
  CourtierForbiddenError,
  eventTargetClasses,
  fromDiscord,
  inChain,
  installCallbackGuards,
  installRestGuard,
  outsideWork,
  type Requester,
  START,
} from "./index.ts";

const COURTIER: Requester = { id: "200000000000000002", role: "courtier", name: "Colden" };

/** Herald's guards on callbacks, as installHooks installs them. */
const installGuards = () => installCallbackGuards(new REST());

/** What each probe saw in a plain Bun process with none of Herald's guards, and the globals there. */
function nativeReport(): { seen: Record<string, Seen>; globals: string[] } {
  const run = Bun.spawnSync([process.execPath, `${import.meta.dir}/context-probes.test-fixture.ts`]);
  return JSON.parse(run.stdout.toString());
}
const native = nativeReport();

/**
 * The APIs whose callbacks Bun runs with no async context (or the context of whatever fires them), each of which the
 * guards bind. A probe that loses its context natively and isn't here is new: bind it, then add it here.
 */
const KNOWN_LOST = [
  "AbortSignal.timeout addEventListener",
  "AbortSignal.timeout onabort",
  "AbortSignal.any",
  "AbortController aborted from outside",
  "EventTarget dispatched from outside",
  "EventTarget handleEvent object",
  "global dispatchEvent",
  "MessageChannel onmessage",
  "MessageChannel addEventListener, posted from outside",
  "structuredClone-transferred MessagePort",
  "BroadcastChannel onmessage",
  "BroadcastChannel addEventListener",
  "Worker onmessage",
  "Worker addEventListener",
  "PerformanceObserver",
  "FinalizationRegistry",
  "EventEmitter emitted from outside",
  "process event emitted from outside",
  "discord.js REST event emitted from outside",
];

test("this Bun drops the async context only where the guards are known to bind it (the probe reports each API)", () => {
  const lost = Object.entries(native.seen).flatMap(([name, seen]) => (seen === "LOST" ? [name] : []));
  // Fails loudly for an API Bun has started to run with no context: bind it in context-guard.ts and list it above.
  expect(lost.filter((name) => !KNOWN_LOST.includes(name))).toEqual([]);
  expect(Object.keys(native.seen).sort()).toEqual(Object.keys(PROBES).sort()); // every probe ran
  expect(native.seen.setTimeout).toBe("KEPT"); // the probe itself works
});

test("under Herald's guards, every callback runs in the context it was registered in: as the courtier, held to their limits, never as Discord", async () => {
  installGuards();
  class FakeRest {
    async queueRequest(_request: { method: string; fullRoute: string }) {
      return "sent";
    }
  }
  const rest = new FakeRest();
  installRestGuard(rest);
  const ban = { method: "PUT", fullRoute: "/guilds/100000000000000001/bans/100000000000000002" };
  const unrefused: Promise<string | null>[] = [];
  const seen = await runProbes(
    (fn) => acting.run(COURTIER, () => workScope.run("task tprobe", () => inChain(START, "tprobe", fn))),
    (name) => {
      unrefused.push(
        rest.queueRequest(ban).then(
          () => name,
          (err) => (err instanceof CourtierForbiddenError ? null : name),
        ),
      );
      return acting.getStore()?.id === COURTIER.id && workScope.getStore() === "task tprobe" && !fromDiscord();
    },
    outsideWork,
  );
  const notKept = Object.entries(seen).filter(([name, s]) => s !== "KEPT" && !(name === "FinalizationRegistry" && s === "NEVER"));
  expect(notKept).toEqual([]); // (a finalizer may not run in time: the garbage collector decides)
  expect((await Promise.all(unrefused)).filter(Boolean)).toEqual([]);
});

/**
 * Every global of a plain Bun process, which code can reach, sorted by what it can call back: those a probe covers, and
 * the rest. A new global fails the sweep until it's placed here (and probed, if it calls code back later).
 */
const PROBED_GLOBALS = [
  "AbortController",
  "AbortSignal",
  "Atomics",
  "BroadcastChannel",
  "EventTarget",
  "FinalizationRegistry",
  "HTMLRewriter",
  "MessageChannel",
  "MessagePort",
  "PerformanceObserver",
  "Promise",
  "ReadableStream",
  "Response",
  "TransformStream",
  "WebSocket",
  "Worker",
  "WritableStream",
  "addEventListener",
  "dispatchEvent",
  "fetch",
  "process",
  "queueMicrotask",
  "removeEventListener",
  "setImmediate",
  "setInterval",
  "setTimeout",
  "structuredClone",
];
const CALLS_NOTHING_BACK_LATER = [
  // Values and namespaces.
  ...["Infinity", "NaN", "undefined", "JSON", "Math", "Intl", "Reflect", "Temporal", "console", "crypto", "navigator"],
  ...["performance", "onerror", "onmessage", "global", "globalThis", "self"],
  // Errors, events and plain data.
  ...["AggregateError", "BuildError", "BuildMessage", "DOMException", "Error", "EvalError", "RangeError", "ReferenceError"],
  ...["ResolveError", "ResolveMessage", "SuppressedError", "SyntaxError", "TypeError", "URIError"],
  ...["CloseEvent", "CustomEvent", "ErrorEvent", "Event", "MessageEvent"],
  ...["Array", "ArrayBuffer", "BigInt", "BigInt64Array", "BigUint64Array", "Blob", "Boolean", "Buffer", "DataView", "Date"],
  ...["File", "Float16Array", "Float32Array", "Float64Array", "FormData", "Headers", "Int16Array", "Int32Array", "Int8Array"],
  ...["Iterator", "Map", "Number", "Object", "Proxy", "RegExp", "Request", "Set", "SharedArrayBuffer", "String", "Symbol"],
  ...["URL", "URLPattern", "URLSearchParams", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap"],
  ...["WeakSet", "Crypto", "CryptoKey", "SubtleCrypto"],
  // Performance entries (an observer's callback is PerformanceObserver's; Performance's own handler is guarded).
  ...["Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserverEntryList"],
  ...["PerformanceResourceTiming", "PerformanceServerTiming", "PerformanceTiming"],
  // Stream parts, whose callbacks are their stream's (probed) or run as their caller's promises do.
  ...["ByteLengthQueuingStrategy", "CountQueuingStrategy", "CompressionStream", "DecompressionStream"],
  ...["ReadableByteStreamController", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest"],
  ...["ReadableStreamDefaultController", "ReadableStreamDefaultReader", "TextDecoder", "TextDecoderStream", "TextEncoder"],
  ...["TextEncoderStream", "TransformStreamDefaultController", "WritableStreamDefaultController"],
  ...["WritableStreamDefaultWriter"],
  // Callbacks called at once, by their caller (disposers, wasm imports), or none.
  ...["AsyncDisposableStack", "DisposableStack", "WebAssembly", "alert", "confirm", "prompt", "postMessage", "reportError"],
  ...["atob", "btoa", "clearImmediate", "clearInterval", "clearTimeout", "decodeURI", "decodeURIComponent", "encodeURI"],
  ...["encodeURIComponent", "escape", "unescape", "isFinite", "isNaN", "parseFloat", "parseInt"],
  // Refused by name before any code runs (code-guard.ts).
  ...["Bun", "Function", "ShadowRealm", "WeakRef", "eval"],
];

/** tslib's helpers, which a dependency of discord.js puts on the global object: they run what they're given at once, or as promises. */
const isTslibHelper = (name: string) => /^__[a-zA-Z]+$/.test(name);

test("every global code can reach is accounted for: probed if it can call code back later", () => {
  const known = new Set([...PROBED_GLOBALS, ...CALLS_NOTHING_BACK_LATER]);
  expect(native.globals.filter((name) => !known.has(name) && !isTslibHelper(name)).sort()).toEqual([]);
  expect(native.globals.filter(isTslibHelper).length).toBeGreaterThan(0); // the probe loads discord.js, as Herald does
  expect([...known].filter((name) => !native.globals.includes(name)).sort()).toEqual([]); // nothing listed that's gone
});

/** Whether `fn` is the runtime's own (a guard's replacement is plain JavaScript). */
const isNative = (fn: unknown) => typeof fn === "function" && Function.prototype.toString.call(fn).includes("[native code]");

test("every global EventTarget's on… handler is guarded, and gives back what code set", () => {
  installGuards();
  const handlers = eventTargetClasses().flatMap(([name, cls]) =>
    Object.getOwnPropertyNames(cls.prototype)
      .filter((key) => /^on[a-z]/.test(key))
      .map((key) => ({ name: `${name}.${key}`, set: Object.getOwnPropertyDescriptor(cls.prototype, key)?.set })),
  );
  expect(handlers.length).toBeGreaterThan(10);
  expect(handlers.filter(({ set }) => !set || isNative(set)).map(({ name }) => name)).toEqual([]);
  const signal = new AbortController().signal;
  const handler = () => {};
  acting.run(COURTIER, () => {
    signal.onabort = handler;
  });
  expect(signal.onabort).toBe(handler);
});

test("an EventTarget listener added during someone's work still behaves as one: added once, removed, once, by signal; outside work it's left alone", async () => {
  installGuards();
  const target = new EventTarget();
  const calls: string[] = [];
  const fn = () => calls.push(`fn:${acting.getStore()?.id ?? "nobody"}`);
  const object = { handleEvent: () => calls.push(`object:${acting.getStore()?.id ?? "nobody"}`) };
  const onceFn = () => calls.push("once");
  const stop = new AbortController();
  const bySignal = () => calls.push("bySignal");
  acting.run(COURTIER, () => {
    target.addEventListener("x", fn);
    target.addEventListener("x", fn); // the same listener again: still once
    target.addEventListener("x", object);
    target.addEventListener("x", onceFn, { once: true });
    target.addEventListener("x", bySignal, { signal: stop.signal });
  });
  const outside = () => calls.push(`outside:${acting.getStore()?.id ?? "nobody"}`);
  target.addEventListener("x", outside);
  outsideWork(() => target.dispatchEvent(new Event("x")));
  expect(calls).toEqual([`fn:${COURTIER.id}`, `object:${COURTIER.id}`, "once", "bySignal", "outside:nobody"]);

  calls.length = 0;
  stop.abort();
  target.removeEventListener("x", fn); // removed by the function code holds, though a wrapper was added
  target.removeEventListener("x", outside);
  outsideWork(() => target.dispatchEvent(new Event("x")));
  expect(calls).toEqual([`object:${COURTIER.id}`]);

  // Added again, in another's work: it runs in that one, the once and signal listeners too, gone as they are.
  calls.length = 0;
  const zed: Requester = { id: "200000000000000003", role: "courtier", name: "Zed" };
  const whose = (label: string) => () => calls.push(`${label}:${acting.getStore()?.id ?? "nobody"}`);
  const again = whose("once again");
  const signalled = whose("signalled again");
  const stopAgain = new AbortController();
  acting.run(COURTIER, () => {
    target.addEventListener("y", again, { once: true });
    target.addEventListener("y", signalled, { signal: stopAgain.signal });
  });
  outsideWork(() => target.dispatchEvent(new Event("y")));
  stopAgain.abort();
  acting.run(zed, () => {
    target.addEventListener("x", fn);
    target.addEventListener("y", again, { once: true });
    target.addEventListener("y", signalled);
  });
  outsideWork(() => target.dispatchEvent(new Event("x")));
  outsideWork(() => target.dispatchEvent(new Event("y")));
  expect(calls).toEqual([
    `once again:${COURTIER.id}`,
    `signalled again:${COURTIER.id}`,
    `object:${COURTIER.id}`,
    `fn:${zed.id}`,
    `once again:${zed.id}`,
    `signalled again:${zed.id}`,
  ]);
});
