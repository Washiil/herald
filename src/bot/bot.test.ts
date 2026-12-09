import { expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Collection, REST } from "discord.js";
import { installRestGuard } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { bus } from "../util/events.ts";
import { DAY_MS } from "../util/time.ts";
import { keepInboxPruned } from "./boot.ts";
import { repliedDecree } from "./follow-up.ts";
import { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";
import { privateReport, reportedCommandId } from "./reports.ts";
import { extractCommand, onMessage } from "./router.ts";
import { shutdown } from "./shutdown.ts";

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
  return { store, client, guild, herald: new Herald({ client, store, monarchId: "m", agent: {} as any }) };
}

/** A fake message that records reactions, replies and channel sends. */
function fakeMessage(content: string, opts: { author?: string; dm?: boolean; mentionsBot?: boolean } = {}) {
  const log: string[] = [];
  const message = {
    content,
    author: { id: opts.author ?? "m", bot: false, username: "queen" },
    member: null,
    guild: null,
    guildId: opts.dm ? null : "g1",
    createdTimestamp: 1000,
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
  expect(extractCommand(fakeMessage("kick Z").message, BOT)).toBeNull(); // a reply's ping alone isn't a mention
  expect(extractCommand(fakeMessage("kick Z", { dm: true, mentionsBot: false }).message, BOT)).toBe("kick Z");
});

test("a reply that only pings Herald is a command when it follows up on a decree, not when it answers a task's post", async () => {
  const { store, herald } = setup();
  store.insertCommand({ channelId: "c1", text: "summarize", userId: "m", messageId: "decree-msg" });
  /** A reply to `replyTo` that pings Herald (mentionsBot) without a mention in its text. */
  const pingingReply = (replyTo: string, referenced: object) =>
    Object.assign(fakeMessage("tasks").message, { reference: { messageId: replyTo }, fetchReference: async () => referenced });
  const taskPost = { author: { id: BOT }, content: "you smell", reference: { messageId: "chatter" } };

  await onMessage(herald, pingingReply("task-post", taskPost));
  expect(store.inbound({ limit: 10 })).toEqual([]);
  await onMessage(herald, pingingReply("decree-msg", taskPost));
  expect(store.inbound({ limit: 10 }).map((r) => [r.text, r.handled_as])).toEqual([["tasks", "builtin"]]);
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

test("messages from strangers, bots and webhooks (Herald's personas among them) are ignored", async () => {
  const { store, herald } = setup();
  const stranger = fakeMessage(`<@${BOT}> tasks`, { author: "x" });
  await onMessage(herald, stranger.message);
  const bot = fakeMessage(`<@${BOT}> tasks`);
  bot.message.author.bot = true;
  await onMessage(herald, bot.message);
  // A webhook's post, even one whose author looks like the monarch, never commands Herald.
  const persona = fakeMessage("tasks", { dm: true });
  persona.message.webhookId = "h1";
  await onMessage(herald, persona.message);
  expect([...stranger.log, ...bot.log, ...persona.log]).toEqual([]);
  expect(store.inbound({ limit: 10 }).map((m) => m.user_id)).toEqual(["x"]); // only the stranger's mention is logged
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
  expect([cast!.status, cast!.text, failed!.status, failed!.outcome]).toEqual([
    "ok",
    "wave hello",
    "error",
    'Order "oops" failed: Error: no dice',
  ]);
  expect(JSON.parse(cast!.code)).toEqual([{ tool: "order", description: "wave", code: store.getOrder("wave")!.code }]);
  expect(store.getOrder("wave")!.uses).toBe(1);
});

test("a cast order announces when it starts and how it ended", async () => {
  const { store, herald } = setup();
  store.saveOrder({ name: "oops", description: "always fails", code: `throw new Error("no " + ctx.args);` });
  const seen: unknown[] = [];
  const offs = [bus.on("command.start", (e) => void seen.push(e)), bus.on("command.end", (e) => void seen.push(e))];
  await onMessage(herald, fakeMessage("oops dice", { dm: true }).message);
  for (const off of offs) off();
  const id = store.recentCommands(1)[0]!.id;
  expect(seen).toEqual([
    { id, channelId: "c1", text: "oops dice", userId: "m", messageId: undefined, guildId: "g1" },
    { id, status: "error", outcome: 'Order "oops" failed: Error: no dice', ms: expect.any(Number) },
  ]);
});

test("every DM and mention is logged with what it was handled as, ignored ones included; other chatter isn't", async () => {
  const { store, herald } = setup();
  store.addCourtier("c2", "Colden");
  store.saveOrder({ name: "wave", description: "wave back", code: "return 1;" });
  const announced: unknown[] = [];
  const off = bus.on("message", (e) => void announced.push(e));
  for (const [text, opts] of [
    ["let me in", { author: "x", dm: true }],
    [`<@${BOT}> tasks`, {}],
    ["wave", { author: "c2", dm: true }],
    ["tasks", { mentionsBot: false }],
  ] as const) {
    await onMessage(herald, fakeMessage(text, opts).message);
  }
  off();

  const [cast] = store.recentCommands(1);
  const logged = store.inbound({ limit: 10 }).map((m) => [m.user_id, m.text, m.is_dm, m.guild_id, m.handled_as, m.command_id]);
  expect(logged).toEqual([
    ["c2", "wave", 1, null, "order", cast!.id],
    ["m", `<@${BOT}> tasks`, 0, "g1", "builtin", null],
    ["x", "let me in", 1, null, "ignored", null],
  ]);
  expect(announced[0]).toEqual({
    id: expect.any(Number),
    at: 1000,
    userId: "x",
    userName: "queen",
    guildId: null,
    channelId: "c1",
    isDm: true,
    text: "let me in",
    handledAs: "ignored",
    commandId: null,
  });
  expect(announced).toHaveLength(3);
});

test("at boot, inbound messages older than the retention period are pruned", () => {
  const { store } = setup();
  const message = {
    userId: "x",
    userName: "n",
    guildId: null,
    channelId: "c",
    isDm: true,
    text: "hi",
    handledAs: "ignored" as const,
    commandId: null,
  };
  store.logInbound({ ...message, at: Date.now() - 31 * DAY_MS });
  store.logInbound({ ...message, at: Date.now() - 29 * DAY_MS });
  const info = spyOn(console, "log").mockImplementation(() => {});
  const stop = keepInboxPruned(store, 30);
  stop();
  info.mockRestore();
  expect(store.inbound({ limit: 10 })).toHaveLength(1);
});

test("a message is logged and announced as soon as its order starts, before the order's work ends", async () => {
  const { store, herald } = setup();
  store.saveOrder({ name: "hold", description: "waits on a reply", code: `await ctx.message.reply({ content: "holding" });` });
  const feed: string[] = [];
  const offs = [
    bus.on("message", (e) => void feed.push(`message ${e.handledAs}`)),
    bus.on("command.start", () => void feed.push("command.start")),
    bus.on("command.end", () => void feed.push("command.end")),
  ];
  const { message } = fakeMessage("hold", { dm: true });
  let replying!: () => void;
  let release!: () => void;
  const replied = new Promise<void>((r) => (replying = r));
  message.reply = () => {
    replying();
    return new Promise<void>((r) => (release = r));
  };

  const handled = onMessage(herald, message);
  await replied;
  const [cast] = store.recentCommands(1);
  expect(cast!.status).toBe("running");
  expect(store.inbound({ limit: 10 })).toMatchObject([{ handled_as: "order", command_id: cast!.id }]);
  release();
  await handled;
  for (const off of offs) off();
  expect(feed).toEqual(["message order", "command.start", "command.end"]);
  expect(store.inbound({ limit: 10 })).toHaveLength(1);
});

test("a decree is logged with its command, even when it fails", async () => {
  const { store, herald } = setup();
  await onMessage(herald, fakeMessage("kick Z", { dm: true }).message);
  const [decree] = store.recentCommands(1);
  expect(decree!.status).toBe("error");
  expect(store.inbound({ limit: 1 })).toMatchObject([{ handled_as: "decree", command_id: decree!.id }]);
});

test("an order a courtier saved is held to courtier limits even when the monarch casts it, and declined past them", async () => {
  const { store, herald } = setup();
  const code = `ctx.kv.set("by", ctx.requester.id);`;
  store.saveOrder({ name: "mine", description: "the monarch's", code });
  store.saveOrder({ name: "theirs", description: "a courtier's", code, ownerId: "c1" });

  const ok = fakeMessage("mine", { dm: true });
  await onMessage(herald, ok.message);
  expect(ok.log).toContain("react:✅");
  expect(store.kvGet("by")).toBe("m");

  const held = fakeMessage("theirs", { dm: true });
  await onMessage(herald, held.message);
  expect(held.log).toContain("react:🚫");
  expect(held.log.at(-1)).toBe(
    'reply:🚫 Order "theirs" declined: Courtiers may not do that (writing to the kv store). Only the monarch may.',
  );
  expect(store.recentCommands(1)[0]).toMatchObject({ user_id: "m", status: "declined" });
});

test("an order cast whose Discord route the guard refuses is declined too", async () => {
  const { store, herald } = setup();
  class IsolatedRest extends REST {}
  const seen: string[] = [];
  const makeRequest = async (url: string) => {
    seen.push(url);
    return new Response("[]", { headers: { "content-type": "application/json" } });
  };
  const rest = new IsolatedRest({ makeRequest: makeRequest as never }).setToken("x");
  installRestGuard(rest);
  herald.client.rest = rest;
  store.saveOrder({
    name: "sneak",
    description: "reads around the guards",
    code: `await ctx.client.rest.get("/guilds/1/../../channels/5/messages");`,
  });

  const cast = fakeMessage("sneak", { dm: true });
  await onMessage(herald, cast.message);
  expect(cast.log).toContain("react:🚫");
  expect(cast.log.at(-1)).toStartWith('reply:🚫 Order "sneak" declined: Herald refuses the Discord route');
  expect(store.recentCommands(1)[0]!.status).toBe("declined");
  expect(seen).toEqual([]);
});

/** A message replying to `replyTo` (if given), whose referenced message is `referenced`. */
function replyMessage(replyTo: string | undefined, referenced: object | null = null) {
  return {
    reference: replyTo ? { messageId: replyTo } : null,
    client: { user: { id: BOT } },
    fetchReference: async () => (referenced ? referenced : Promise.reject(new Error("Unknown Message"))),
  } as any;
}

test("a reply follows up on the decree it replies to, directly or through Herald's own message", async () => {
  const { store } = setup();
  const id = store.insertCommand({ channelId: "c1", text: "summarize", userId: "m", messageId: "decree-msg" });
  const failed = store.insertCommand({ channelId: "c1", text: "kick Z", userId: "m", messageId: "other" });
  const herald = (content: string, reference?: string) => ({
    author: { id: BOT },
    content,
    reference: reference ? { messageId: reference } : null,
  });

  expect((await repliedDecree(replyMessage("decree-msg"), store))?.id).toBe(id);
  expect((await repliedDecree(replyMessage("summary-msg", herald("Here's the summary", "decree-msg")), store))?.id).toBe(id);
  const inServer = { inGuild: () => true, url: "https://discord/msg" } as any;
  const report = privateReport(failed, inServer, "kick Z", "error", "Z outranks me");
  expect((await repliedDecree(replyMessage("report-msg", herald(report)), store))?.id).toBe(failed);
  const declined = privateReport(id, inServer, "summarize", "declined", "only the monarch may");
  expect((await repliedDecree(replyMessage("declined-msg", herald(declined)), store))?.id).toBe(id);

  expect(await repliedDecree(replyMessage(undefined), store)).toBeNull();
  expect(await repliedDecree(replyMessage("gone"), store)).toBeNull(); // the replied message can't be fetched
  expect(await repliedDecree(replyMessage("x", { author: { id: "someone" }, content: report, reference: null }), store)).toBeNull();
  expect(await repliedDecree(replyMessage("x", herald("just chatting")), store)).toBeNull();
});

test("failure and decline reports name the decree from a server and only give the reason in a DM", () => {
  const server = { inGuild: () => true, url: "https://discord/msg" } as any;
  const dm = { inGuild: () => false } as any;
  const failed = privateReport(12, server, "kick Z", "error", "Z outranks me");
  expect(failed).toBe("❌ #12 failed: https://discord/msg\n> kick Z\nZ outranks me");
  expect(reportedCommandId(failed)).toBe(12);
  const declined = privateReport(13, server, "kick Z", "declined", "only the monarch may kick");
  expect(declined).toBe("🚫 #13 declined: https://discord/msg\n> kick Z\nonly the monarch may kick");
  expect(reportedCommandId(declined)).toBe(13);
  expect(privateReport(12, dm, "kick Z", "error", "Z outranks me")).toBe("❌ Z outranks me");
  expect(privateReport(13, dm, "kick Z", "declined", "only the monarch may kick")).toBe("🚫 only the monarch may kick");
  expect(reportedCommandId("❌ Z outranks me")).toBeNull();
  expect(reportedCommandId("🚫 #13 failed: mixed up")).toBeNull();
});

test("tellPrivately reports a DM reply that couldn't be sent", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const { message } = fakeMessage("help", { dm: true });
  message.reply = async () => Promise.reject(new Error("Cannot send messages to this user"));
  expect(await tellPrivately(message as any, { id: "m", role: "monarch", name: "Queen" }, "hello")).toBe(false);
  error.mockRestore();
});

test("shutdown runs the stoppers first, then pauses tasks without ending them, logs out and closes the database", async () => {
  const { store, client, herald } = setup();
  const calls: string[] = [];
  client.destroy = async () => void calls.push("destroy");
  const { id } = await herald.tasks.create({
    description: "bell",
    code: `task.on("messageCreate", () => {});`,
    commandId: null,
    ctx: {} as any,
  });
  const stoppers = [
    async () => void calls.push(`admin, db open: ${store.getTask(id)?.status}`),
    () => {
      throw new Error("a broken stopper");
    },
    () => void calls.push("timer"),
  ];
  const error = spyOn(console, "error").mockImplementation(() => {});
  expect(await shutdown(herald, stoppers)).toBe(1);
  error.mockRestore();
  expect(calls).toEqual(["admin, db open: active", "timer", "destroy"]);
  expect(herald.tasks.list()).toEqual([]);
  expect(() => store.getTask(id)).toThrow(); // closed
});

test("older decrees and tasks get their channel's server, or the home server", () => {
  const { store, client, herald } = setup();
  client.channels.cache.set("c-in-g1", { guildId: "g1" });
  const inServer = store.insertCommand({ channelId: "c-in-g1", text: "in a server" });
  const byDm = store.insertCommand({ channelId: "dm-channel", text: "by DM" });
  store.insertTask({ id: "t1", description: "from the DM decree", code: "c", commandId: byDm });
  herald.scopeOlderRows();
  expect([store.getCommand(inServer)!.guild_id, store.getCommand(byDm)!.guild_id, store.getTask("t1")!.guild_id]).toEqual([
    "g1",
    "g1",
    "g1",
  ]);
});
