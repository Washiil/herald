import { expect, test } from "bun:test";
import { describeError, errorMessage, formatError } from "./errors.ts";
import { channelIdFrom, userIdFrom } from "./snowflake.ts";
import { chunk, clip, listOr, show, truncate } from "./text.ts";

test("chunk splits text and always returns at least one piece", () => {
  expect(chunk("")).toEqual([""]);
  expect(chunk("abcde", 2)).toEqual(["ab", "cd", "e"]);
  expect(chunk("x".repeat(3800))).toHaveLength(2);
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
  expect(listOr(["a", "b"], "none", "; ")).toBe("a; b");
});

test("error helpers handle errors, error codes and non-errors", () => {
  const coded = Object.assign(new TypeError("bad"), { code: 50013 });
  expect(describeError(coded)).toMatchObject({ name: "TypeError", message: "bad (code 50013)" });
  expect(formatError(new RangeError("nope"))).toBe("RangeError: nope");
  expect(formatError("plain")).toBe("Thrown: plain");
  expect(errorMessage(new Error("boom"))).toBe("boom");
  expect(errorMessage(42)).toBe("42");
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
