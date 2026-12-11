import { expect, spyOn, test } from "bun:test";
import { DiscordAPIError } from "discord.js";
import { describeError, errorMessage, formatError } from "./errors.ts";
import { EventBus } from "./events.ts";
import { RingBuffer } from "./ring-buffer.ts";
import { channelIdFrom, isDiscordId, userIdFrom } from "./snowflake.ts";
import { chunk, clip, inertText, listOr, show, truncate } from "./text.ts";
import { startOfDay } from "./time.ts";

test("chunk splits text and always returns at least one piece", () => {
  expect(chunk("")).toEqual([""]);
  expect(chunk("abcde", 2)).toEqual(["ab", "cd", "e"]);
  expect(chunk("x".repeat(3800))).toHaveLength(2);
  // Between lines, else words, where it can.
  expect(chunk("one two\nthree four", 12)).toEqual(["one two", "three four"]);
  expect(chunk("hello <@123> there", 14)).toEqual(["hello <@123>", "there"]);
});

test("chunk never makes a blank piece or one too long, loses no text, and leaves no heading on its own", () => {
  const paragraph = "word ".repeat(500).trim();
  const inputs = [`\n\n${paragraph}`, `     \n${"y".repeat(1900)}`, `a\n${" ".repeat(1950)}b`, "z".repeat(5000)];
  for (const text of inputs) {
    const pieces = chunk(text);
    expect(pieces.every((p) => p.trim() !== "" && p.length <= 1900)).toBe(true);
    expect(pieces.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  }
  expect(chunk(`**Title**\n\n${"x ".repeat(1250)}`)).toHaveLength(2);
  expect(chunk(" \n ")).toEqual([""]);
});

test("clip keeps one short line", () => {
  expect(clip("short", 10)).toBe("short");
  expect(clip("two\n  lines", 20)).toBe("two lines");
  expect(clip("x".repeat(12), 10)).toBe(`${"x".repeat(9)}…`);
});

test("truncate, show and listOr", () => {
  expect(truncate("short", 10)).toBe("short");
  expect(truncate("x".repeat(12), 10)).toBe(`${"x".repeat(10)}\n…[truncated 2 chars]`);
  expect(show("text")).toBe("text");
  expect(show({ a: 1 })).toBe("{ a: 1 }");
  expect(listOr([], "none")).toBe("none");
  expect(listOr(["a", "b"], "none")).toBe("a, b");
});

test("error helpers handle errors, error codes and non-errors", () => {
  const coded = Object.assign(new TypeError("bad"), { code: 50013 });
  expect(describeError(coded)).toMatchObject({ name: "TypeError", message: "bad (code 50013)" });
  expect(formatError(new RangeError("nope"))).toBe("RangeError: nope");
  expect(formatError("plain")).toBe("Thrown: plain");
  expect(errorMessage(new Error("boom"))).toBe("boom");
  expect(errorMessage(42)).toBe("42");
  // A Discord API error names the call it came from, a webhook's cut before its token; no stack unless asked for.
  const url = "https://discord.com/api/v10/webhooks/123/s3cret-token?wait=true";
  const refused = new DiscordAPIError({ message: "Missing Permissions", code: 50013 }, 50013, 403, "POST", url, {});
  expect(describeError(refused)).toEqual({
    name: "DiscordAPIError[50013]",
    message: "Missing Permissions (code 50013; POST /webhooks/123)",
  });
});

test("ids come from mentions of the right kind or bare snowflakes", () => {
  expect(userIdFrom("<@123456789012345678>")).toBe("123456789012345678");
  expect(userIdFrom("<@!123456789012345678>")).toBe("123456789012345678");
  expect(userIdFrom("123456789012345678")).toBe("123456789012345678");
  expect(userIdFrom("<#123456789012345678>")).toBeNull();
  expect(userIdFrom("zed")).toBeNull();
  expect(channelIdFrom("<#123456789012345678>")).toBe("123456789012345678");
  expect(channelIdFrom("<@123456789012345678>")).toBeNull();
  expect(channelIdFrom("12345")).toBeNull();
});

test("the event bus delivers to listeners until they unsubscribe, and a failing listener spoils nothing", async () => {
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  const bus = new EventBus();
  const seen: string[] = [];
  expect(bus.listening("task.run")).toBe(false);
  bus.on("task.run", () => {
    throw new Error("listener broke");
  });
  bus.on("task.run", async () => Promise.reject(new Error("async listener broke")));
  const off = bus.on("task.run", (e) => void seen.push(e.id));
  bus.on("task.status", (e) => void seen.push(`status ${e.id}`));
  expect(bus.listening("task.run")).toBe(true);

  bus.emit("task.run", { id: "t1", ms: 1, ok: true, error: null });
  off();
  bus.emit("task.run", { id: "t2", ms: 1, ok: true, error: null });
  bus.emit("task.status", { id: "t3", status: "done", error: null });
  bus.emit("usage", { source: "ai", model: "m", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 });
  await new Promise((r) => setTimeout(r, 0));
  expect(seen).toEqual(["t1", "status t3"]);
  expect(quiet.mock.calls.map((c) => String(c[1]))).toEqual([
    "Error: listener broke",
    "Error: listener broke",
    "Error: async listener broke",
    "Error: async listener broke",
  ]);
  quiet.mockRestore();
});

test("a ring buffer keeps only the newest items, oldest first", () => {
  const ring = new RingBuffer<number>(3);
  expect(ring.toArray()).toEqual([]);
  for (const n of [1, 2]) ring.push(n);
  expect(ring.toArray()).toEqual([1, 2]);
  for (const n of [3, 4, 5, 6, 7]) ring.push(n);
  expect(ring.toArray()).toEqual([5, 6, 7]);
});

test("startOfDay is local midnight", () => {
  expect(startOfDay(new Date(2026, 0, 2, 15, 30))).toBe(+new Date(2026, 0, 2));
});

test("inertText describes a value without running any of it: no getter, toString, inspect hook or proxy trap", () => {
  const ran: string[] = [];
  const note = (what: string) => () => {
    ran.push(what);
    return "ran";
  };
  const hostile = {
    [Symbol.for("nodejs.util.inspect.custom")]: note("inspect"),
    toString: note("toString"),
    [Symbol.toPrimitive]: note("toPrimitive"),
    get [Symbol.toStringTag]() {
      return note("tag getter")();
    },
  };
  const trap = (name: string) => () => {
    ran.push(`trap ${name}`);
    return undefined;
  };
  const proxy = new Proxy({}, { get: trap("get"), getPrototypeOf: trap("proto") as never, getOwnPropertyDescriptor: trap("gopd") });
  class Sly extends Error {
    get message() {
      return note("message getter")();
    }
  }
  const real = new RangeError("too far");
  const hidden = new Sly();
  Object.setPrototypeOf(hidden, proxy); // a proxy up the chain isn't asked either: it's just an object, then
  expect(inertText(hostile)).toBe("[object Object]");
  expect(inertText(proxy)).toBe("[a Proxy]");
  expect(inertText(new Sly())).toStartWith("Error: \n"); // its message is a getter, so it's left out
  expect(inertText(hidden)).toBe("[object Object]");
  expect(inertText(Object.assign(Object.create({ [Symbol.toStringTag]: "Bell" }), {}))).toBe("[object Bell]");
  expect(inertText(real)).toStartWith("RangeError: too far\n");
  expect([inertText("s"), inertText(4), inertText(null), inertText(undefined), inertText(Symbol("x")), inertText(5n)]).toEqual([
    "s",
    "4",
    "null",
    "undefined",
    "Symbol(x)",
    "5",
  ]);
  expect([inertText([1, 2]), inertText(() => 1)]).toEqual(["[an array of 2]", "[a function]"]);
  expect(ran).toEqual([]);
  // However big it is, it's logged cut short.
  expect(inertText("x".repeat(5_000_000)).length).toBeLessThan(2100);
  expect(inertText(new Error("y".repeat(5_000_000))).length).toBeLessThan(2100);
});

test("show and describeError say so when the value throws as it's described", () => {
  const throws = {
    [Symbol.for("nodejs.util.inspect.custom")]: () => {
      throw new Error("no");
    },
  };
  expect(show(throws)).toBe("(a value that threw while being shown)");
  const bad = Object.defineProperty(new Error("x"), "stack", {
    get() {
      throw new Error("no stack");
    },
  });
  expect(describeError(bad)).toEqual({ name: "Thrown", message: "(a value that threw while being described)" });
  // errorMessage gives a string whatever the message is, and says so when reading it throws.
  const throwing = Object.defineProperty(new Error("x"), "message", {
    get() {
      throw new Error("no");
    },
  });
  expect(errorMessage(throwing)).toBe("(a value that threw while being described)");
  expect(errorMessage(Object.assign(new Error("x"), { message: 5 }))).toBe("5");
  expect(errorMessage({ toString: () => ({}) })).toBe("(a value that threw while being described)");
});

test("an id is 15 to 25 digits, bare or in a mention: a longer run of digits is no one's", () => {
  const [short, long] = ["1".repeat(14), "1".repeat(26)];
  expect([isDiscordId("1".repeat(15)), isDiscordId("1".repeat(25)), isDiscordId(short), isDiscordId(long)]).toEqual([
    true,
    true,
    false,
    false,
  ]);
  for (const query of [long, `<@${long}>`, `<@!${long}>`, short]) expect(userIdFrom(query)).toBeNull();
  expect([channelIdFrom(long), channelIdFrom(`<#${long}>`)]).toEqual([null, null]);
  expect(userIdFrom(`<@${"9".repeat(25)}>`)).toBe("9".repeat(25));
});
