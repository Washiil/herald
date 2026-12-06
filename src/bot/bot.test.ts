import { expect, test } from "bun:test";
import { Collection } from "discord.js";
import { EventEmitter } from "node:events";
import { openDb, Store } from "../db/index.ts";
import { Herald } from "./herald.ts";
import { extractCommand, onMessage } from "./router.ts";

const BOT = "999";

function fakeClient(guilds: [string, object][] = []) {
  return Object.assign(new EventEmitter(), {
    user: { id: BOT },
    guilds: { cache: new Collection(guilds) },
    channels: { cache: new Collection() },
    users: { fetch: async () => ({ send: async () => {} }) },
  }) as any;
}

function setup() {
  const store = new Store(openDb(":memory:"));
  const guild = { id: "g1", members: { fetch: async () => Promise.reject(new Error("Unknown Member")) } };
  const client = fakeClient([["g1", guild]]);
  return { store, client, guild, herald: new Herald(client, store, "m") };
}

/** A fake message that records reactions, replies and channel sends. */
function fakeMessage(content: string, opts: { author?: string; dm?: boolean; mentionsBot?: boolean } = {}) {
  const log: string[] = [];
  const message = {
    content,
    author: { id: opts.author ?? "m", bot: false, username: "queen" },
    member: null,
    guild: null,
    channelId: "c1",
    url: "https://discord/msg",
    client: fakeClient(),
    channel: { isDMBased: () => !!opts.dm, isSendable: () => true, send: async (p: any) => void log.push(`send:${p.content}`) },
    inGuild: () => !opts.dm,
    mentions: { users: new Collection(opts.mentionsBot === false ? [] : [[BOT, {}]]) },
    react: async (emoji: string) => {
      log.push(`react:${emoji}`);
      return { users: { remove: async () => void log.push(`unreact:${emoji}`) } };
    },
    reply: async (p: any) => void log.push(`reply:${p.content}`),
  } as any;
  return { message, log };
}

test("extractCommand needs a mention in servers but not in DMs", () => {
  expect(extractCommand(fakeMessage(`<@${BOT}> kick Z`).message, BOT)).toBe("kick Z");
  expect(extractCommand(fakeMessage(`<@!${BOT}>  tasks `).message, BOT)).toBe("tasks");
  expect(extractCommand(fakeMessage("kick Z", { mentionsBot: false }).message, BOT)).toBeNull();
  expect(extractCommand(fakeMessage("kick Z", { dm: true, mentionsBot: false }).message, BOT)).toBe("kick Z");
});

test("requesters: the monarch, courtiers, and nobody else", () => {
  const { store, herald, guild } = setup();
  store.addCourtier("c1", "Colden");
  expect(herald.requesterFor("m", "Queen")).toEqual({ id: "m", role: "monarch", name: "Queen" });
  expect(herald.requesterFor("c1", "ignored")).toEqual({ id: "c1", role: "courtier", name: "Colden" });
  expect(herald.requesterFor("x", "Rando")).toBeNull();
  expect(herald.courtier("gone")).toEqual({ id: "gone", role: "courtier", name: "gone" });
  expect(herald.protectedMembers()).toEqual({ m: "the monarch", [BOT]: "Herald" });
  expect(herald.homeGuild()).toBe(guild as any); // the only server Herald is in
});

test("built-ins are answered privately: in a DM as a reply", async () => {
  const { herald } = setup();
  const { message, log } = fakeMessage("tasks", { dm: true });
  await onMessage(herald, message);
  expect(log).toEqual(["reply:No tasks are active."]);
});

test("messages from strangers and bots are ignored", async () => {
  const { herald } = setup();
  const stranger = fakeMessage(`<@${BOT}> tasks`, { author: "x" });
  await onMessage(herald, stranger.message);
  const bot = fakeMessage(`<@${BOT}> tasks`);
  bot.message.author.bot = true;
  await onMessage(herald, bot.message);
  expect([...stranger.log, ...bot.log]).toEqual([]);
});

test("a cast order is recorded, reacted to, and failures are reported privately", async () => {
  const { store, herald } = setup();
  store.saveOrder({ name: "wave", description: "wave back", code: `await ctx.message.reply({ content: "👋 " + ctx.args }); return 1;` });
  store.saveOrder({ name: "oops", description: "always fails", code: `throw new Error("no " + ctx.args);` });

  const ok = fakeMessage("wave hello", { dm: true });
  await onMessage(herald, ok.message);
  expect(ok.log).toEqual(["react:⏳", "reply:👋 hello", "unreact:⏳", "react:✅"]);

  const bad = fakeMessage("oops dice", { dm: true });
  await onMessage(herald, bad.message);
  expect(bad.log).toEqual(["react:⏳", "unreact:⏳", "react:❌", 'reply:❌ Order "oops" failed: Error: no dice']);

  const [failed, cast] = store.recentCommands(2);
  expect([cast!.status, cast!.text, failed!.status, failed!.outcome]).toEqual(["ok", "wave hello", "error", 'Order "oops" failed: Error: no dice']);
  expect(JSON.parse(cast!.code)).toEqual([{ tool: "order", description: "wave", code: store.getOrder("wave")!.code }]);
  expect(store.getOrder("wave")!.uses).toBe(1);
});
