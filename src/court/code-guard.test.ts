// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the strings here are code under test, "${…}" and all.
import { expect, test } from "bun:test";
import { blankStrings, blockedCode, CodeBlockedError, checkCode } from "./code-guard.ts";

test("strings, templates and comments are blanked, but interpolations stay code", () => {
  expect(blankStrings(`a("process") + 'x' // global\nb /* eval( */ c`)).toBe(`a("       ") + ' ' ${" ".repeat(9)}\nb ${" ".repeat(11)} c`);
  expect(blankStrings("`hi ${ctx.client.token} {x} ${{ a: 1 }.a}`")).toBe("`   ${ctx.client.token}     ${{ a: 1 }.a}`");
  expect(blankStrings(`"esc \\" process" + process`)).toBe(`"${" ".repeat(14)}" + process`);
});

test("the obvious routes to secrets and the host are blocked", () => {
  const blocked = [
    "return ctx.client.token",
    "return ctx.client?.token",
    "return ctx.client . token",
    'return ctx.client["token"]',
    "return ctx.client[`token`]",
    "return process.env",
    'return globalThis["proc" + "ess"]',
    "global.x = 1",
    "return Bun.env",
    'require("fs")',
    'await import("node:fs")',
    "import.meta.dir",
    'eval("1")',
    'new Function("return 1")()',
    '(async () => {}).constructor("return 1")',
    'const k = "DISCORD_TOKEN"',
    'const t = "HERALD_ADMIN_TOKEN"',
    'const c = "HERALD_ADMIN_COURTIER_TOKEN"',
    'const s = "DISCORD_CLIENT_SECRET"',
    "return `${ctx.client.token}`",
    "return self.location",
    "const g = self; return g",
    'new ShadowRealm().evaluate("1")',
    "new Worker(url)",
    "const { port1 } = new MessageChannel()",
    "new BroadcastChannel('x')",
    "new FinalizationRegistry(() => {})",
    "new WeakRef(member)",
  ];
  for (const code of blocked) expect([code, blockedCode(code) !== null]).toEqual([code, true]);
  expect(() => checkCode("return process")).toThrow(CodeBlockedError);
});

test("ordinary code, and those words inside text, still run", () => {
  const allowed = [
    'await ctx.message.reply("Summarize the process; it was a global effort")',
    "const tokens = 5; return tokens",
    "await ctx.ai(`Explain eval( and require( to ${ctx.requester.name}`)",
    "// we don't touch process here\nreturn 1",
    "const counts = { globalCount: 1 }; return counts.globalCount",
    'await ctx.channel.send("Workers of the world, unite: a self-portrait")',
    "const selfie = 1; const workers = 2; return selfie + workers",
    "const loop = {}; loop.self = loop; return { self: m.self }",
  ];
  for (const code of allowed) expect([code, blockedCode(code)]).toEqual([code, null]);
});
