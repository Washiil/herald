import { expect, test } from "bun:test";
import { formatResult, runCode } from "./sandbox.ts";

test("returns values and captures console output", async () => {
  const r = await runCode(`console.log("hi", ctx.n); console.warn({a: 1}); return ctx.n * 2;`, { ctx: { n: 21 } });
  expect(r.ok).toBe(true);
  expect(r.shown).toBe("42");
  expect(r.logs).toEqual(["hi 21", "[warn] { a: 1 }"]);
  expect(formatResult(r)).toContain("42");
});

test("supports await", async () => {
  const r = await runCode(`await new Promise(r => setTimeout(r, 5)); return "done";`, { ctx: {} });
  expect(r.shown).toBe("done");
});

test("reports thrown errors and syntax errors", async () => {
  const thrown = await runCode(`throw new RangeError("nope")`, { ctx: {} });
  expect(thrown.ok).toBe(false);
  expect(thrown.error?.name).toBe("RangeError");
  expect(formatResult(thrown)).toContain("RangeError: nope");

  const syntax = await runCode(`return (`, { ctx: {} });
  expect(syntax.ok).toBe(false);
  expect(syntax.error?.name).toBe("SyntaxError");
});

test("times out long-running code", async () => {
  const r = await runCode(`await new Promise(() => {});`, { ctx: {} }, { timeoutMs: 20 });
  expect(r.ok).toBe(false);
  expect(r.error?.name).toBe("TimeoutError");
});

test("refuses blocked code before running it", async () => {
  const ctx = { ran: false, client: { token: "secret" } };
  const r = await runCode(`ctx.ran = true; return ctx.client.token;`, { ctx });
  expect([r.ok, r.error?.name, ctx.ran]).toEqual([false, "CodeBlockedError", false]);
  expect(formatResult(r)).toContain("`.token`");
});

test("truncates huge output", async () => {
  const r = await runCode(`return "x".repeat(10000);`, { ctx: {} });
  expect(formatResult(r).length).toBeLessThan(4200);
});
