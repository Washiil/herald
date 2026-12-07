import { expect, test } from "bun:test";
import { Collection } from "discord.js";
import { migrate, openDb, Store } from "../db/index.ts";
import { runCode } from "../runtime/sandbox.ts";
import { invalidOrderName, matchOrder, SUMMARY_ORDER } from "./index.ts";

const SEEDS = { orders: [SUMMARY_ORDER], blockedChannels: [] };

test("order names are one lowercase word and not a built-in", () => {
  expect(invalidOrderName("summary")).toBeNull();
  expect(invalidOrderName("roll-call2")).toBeNull();
  expect(invalidOrderName("Summary")).toContain("lowercase");
  expect(invalidOrderName("two words")).toContain("one word");
  expect(invalidOrderName("history")).toContain("built-in");
});

test("matchOrder splits the name from its arguments", () => {
  const store = new Store(openDb(":memory:", SEEDS));
  const lookup = (n: string) => store.getOrder(n);
  expect(matchOrder("summary", lookup)?.args).toBe("");
  expect(matchOrder("SUMMARY general  6 hours", lookup)).toMatchObject({ order: { name: "summary" }, args: "general  6 hours" });
  expect(matchOrder("summarize everything", lookup)).toBeNull();
  expect(matchOrder("kick Z", lookup)).toBeNull();
});

test("the summary order is seeded once, and forgetting it sticks", () => {
  const db = openDb(":memory:", SEEDS);
  const store = new Store(db);
  expect(store.getOrder("summary")?.code).toBe(SUMMARY_ORDER.code);
  expect(store.deleteOrder("summary")).toBe(true);
  migrate(db, SEEDS);
  expect(store.getOrder("summary")).toBeNull();
});

function fakeChannel(id: string, name: string, dm = false) {
  return { id, name, isDMBased: () => dm, isTextBased: () => true, isThread: () => false };
}

function fakeCtx(args: string, opts: { inDm?: boolean; messages?: object[] } = {}) {
  const general = fakeChannel("1", "general");
  const memes = fakeChannel("2", "memes");
  const calls = { fetched: [] as { channel: string; hours: number }[], prompts: [] as string[], replies: [] as string[] };
  const ctx = {
    args,
    channel: opts.inDm ? fakeChannel("9", "dm", true) : memes,
    guild: {
      systemChannel: null,
      channels: {
        cache: new Collection([
          ["1", general],
          ["2", memes],
        ] as [string, object][]),
      },
    },
    message: { reply: async (p: { content: string }) => void calls.replies.push(p.content) },
    fetchMessages: async (channel: { name: string }, { since }: { since: number }) => {
      calls.fetched.push({ channel: channel.name, hours: Math.round((Date.now() - since) / 360000) / 10 });
      return (
        opts.messages ?? [
          { author: { bot: false, username: "zed" }, member: { displayName: "Zed" }, content: "the castle is on fire" },
          { author: { bot: true, username: "herald" }, content: "noise" },
        ]
      );
    },
    ai: async (prompt: string) => {
      calls.prompts.push(prompt);
      return "- Zed reports a castle fire";
    },
  };
  return { ctx, calls };
}

test("summary: defaults to this channel and 3 hours, and posts a short summary", async () => {
  const { ctx, calls } = fakeCtx("");
  const r = await runCode(SUMMARY_ORDER.code, { ctx });
  expect(r.ok).toBe(true);
  expect(calls.fetched).toEqual([{ channel: "memes", hours: 3 }]);
  expect(calls.prompts[0]).toContain("Zed: the castle is on fire");
  expect(calls.prompts[0]).not.toContain("noise");
  expect(calls.replies).toEqual(["**#memes, last 3h**\n- Zed reports a castle fire"]);
});

test("summary: hours and channel arguments, by name or mention, also from DMs", async () => {
  for (const [args, inDm, expected] of [
    ["6", false, { channel: "memes", hours: 6 }],
    ["general 12 hours", false, { channel: "general", hours: 12 }],
    ["<#1> 2h", false, { channel: "general", hours: 2 }],
    ["", true, { channel: "general", hours: 3 }], // DM falls back to #general
    ["100", false, { channel: "memes", hours: 48 }], // capped
  ] as const) {
    const { ctx, calls } = fakeCtx(args, { inDm });
    const r = await runCode(SUMMARY_ORDER.code, { ctx });
    expect([args, r.ok, calls.fetched[0]]).toEqual([args, true, expected]);
  }
});

test("summary: unknown channel throws a clear error; quiet channels say so without calling Claude", async () => {
  const unknown = await runCode(SUMMARY_ORDER.code, { ctx: fakeCtx("throne-room").ctx });
  expect(unknown.error?.message).toBe('I can\'t find a channel called "throne-room".');
  const { ctx, calls } = fakeCtx("", { messages: [] });
  expect((await runCode(SUMMARY_ORDER.code, { ctx })).ok).toBe(true);
  expect(calls.prompts).toEqual([]);
  expect(calls.replies).toEqual(["Nothing was said in #memes, last 3h."]);
});
