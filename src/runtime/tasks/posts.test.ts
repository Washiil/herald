import { expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { makeURLSearchParams, REST, Routes } from "discord.js";
import { acting, installListenerGuard, installRestGuard, outsideActing } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { bus } from "../../util/events.ts";
import { setLogLevel, workScope } from "../../util/log.ts";
import { droppedLine } from "./bus.ts";
import { beginChain, type Chain, currentChain, START } from "./chain.ts";
import { TaskManager } from "./index.ts";
import { installPostOrigins, PostOrigins, postOf } from "./posts.ts";

const PERSONA_HOOK = "111111111111111111"; // the webhook Herald's personas post through
const APP = "999999999999999999"; // Herald's application: interaction follow-ups are posted through its webhook
const CHANNEL = "100000000000000000";
const BLOCKED = "500000000000000000";
const JSON_HEADERS = { "content-type": "application/json" };

/** A message as the gateway gives it, for a post Discord made. */
type Gateway = Record<string, unknown> & { id: string };

/**
 * A fake Discord behind discord.js's real REST: it answers posts (in a channel, through a webhook, an interaction's
 * reply, a forum post), and tells the gateway about each message it made, after its answer (as usual) or before it (the
 * race). Pinning a message makes Herald's system message ("pinned a message"), as Discord's does; an interaction answered
 * twice is refused, as Discord does. `hold` keeps answers back until `release`; `refuse` answers 403. The gateway's
 * events come from no async context, as the real gateway's do.
 */
function fakeDiscord(client: EventEmitter) {
  let next = 800000000000000000n;
  const state = { gateway: "after" as "after" | "before" | "never", hold: false, refuse: false, posted: [] as Gateway[] };
  const answered = new Set<string>();
  const held: (() => void)[] = [];
  const gateway = (message: Gateway) =>
    outsideActing(() => workScope.exit(() => beginChain(() => client.emit("messageCreate", { guildId: "g1", ...message }))));
  const makeRequest = async (url: string, init: { body?: unknown }) => {
    const path = new URL(url).pathname.replace(/^\/api\/v\d+/, "");
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, any>) : {};
    if (state.refuse)
      return new Response(JSON.stringify({ message: "Missing Permissions", code: 50013 }), { status: 403, headers: JSON_HEADERS });
    const id = String(next++);
    if (/^\/channels\/\d+\/(messages\/)?pins\/\d+$/.test(path)) {
      setTimeout(() => gateway({ id, author: { id: "bot", bot: true }, system: true, type: 6, content: "" }), 1);
      return new Response(null, { status: 204 });
    }
    const forum = path.match(/^\/channels\/(\d+)\/threads$/)?.[1];
    if (forum) {
      const starter: Gateway = { id, channelId: id, author: { id: "bot", bot: true }, content: body.message?.content };
      state.posted.push(starter);
      setTimeout(() => gateway(starter), 1);
      return new Response(JSON.stringify({ id, type: 11, parent_id: forum, message: { id, content: body.message?.content } }), {
        headers: JSON_HEADERS,
      });
    }
    const reply = path.match(/^\/interactions\/(\d+)\//)?.[1];
    if (reply && answered.has(reply))
      return new Response(JSON.stringify({ message: "Interaction has already been acknowledged.", code: 40060 }), {
        status: 400,
        headers: JSON_HEADERS,
      });
    if (reply) answered.add(reply);
    const hook = path.match(/^\/webhooks\/(\d+)\//)?.[1];
    const message: Gateway = reply
      ? { id, author: { id: "bot", bot: true }, content: body.data?.content, interactionMetadata: { id: reply } }
      : hook
        ? {
            id,
            webhookId: hook,
            applicationId: "bot",
            author: { id: hook, bot: true, username: body.username ?? "Herald" },
            content: body.content,
          }
        : { id, author: { id: "bot", bot: true }, content: body.content };
    state.posted.push(message);
    if (state.gateway === "before") gateway(message);
    if (state.hold) await new Promise<void>((r) => held.push(r));
    if (state.gateway === "after") setTimeout(() => gateway(message), 1);
    return reply
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify({ id, channel_id: CHANNEL }), { headers: JSON_HEADERS });
  };
  class FakeRest extends REST {}
  const rest = new FakeRest({ makeRequest: makeRequest as never, retries: 0 }).setToken("x");
  const release = () => {
    for (const r of held.splice(0)) r();
  };
  return { rest, state, gateway, release };
}

/**
 * Tasks wired as Herald's: running as their owners, Herald's posts noted on the REST layer (before the guard, as at
 * startup), and a ctx whose helpers post as Herald does: in a channel, as a persona, as an interaction's reply or
 * follow-up. `seen` collects what tasks note.
 */
function setup(maxWaitMs = 100, client = new EventEmitter()) {
  const store = new Store(openDb(":memory:"));
  const posts = new PostOrigins(maxWaitMs);
  const discord = fakeDiscord(client);
  const { rest } = discord;
  installPostOrigins(rest, posts);
  installRestGuard(rest, { isBlockedChannel: (id) => id === BLOCKED });
  const wait = makeURLSearchParams({ wait: true });
  const seen: unknown[] = [];
  const ctx = {
    seen,
    say: (content: string, channel = CHANNEL) => rest.post(Routes.channelMessages(channel), { body: { content } }),
    as: (username: string, content: string) => rest.post(Routes.webhook(PERSONA_HOOK, "tok"), { body: { content, username }, query: wait }),
    reply: (interactionId: string, content: string) =>
      rest.post(Routes.interactionCallback(interactionId, "itok"), { body: { type: 4, data: { content } }, auth: false }),
    followUp: (content: string) => rest.post(Routes.webhook(APP, "itok"), { body: { content }, query: wait, auth: false }),
    pin: (messageId: string) => rest.put(Routes.channelPin(CHANNEL, messageId)),
    forum: (content: string) => rest.post(Routes.threads(CHANNEL), { body: { name: "a post", message: { content } } }),
    fake: (message: Record<string, unknown>) => client.emit("messageCreate", { guildId: "g1", ...message }),
    fakeId: "",
    chain: () => currentChain(),
    who: () => [acting.getStore()?.id ?? null, workScope.getStore() ?? null],
  };
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    ownsWebhook: (id) => id === PERSONA_HOOK,
    posts,
    taskCtx: async () => ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: row.owner_id }, fn) : fn()),
    outside: outsideActing,
  });
  const start = async (code: string, ownerId?: string) =>
    (await manager.create({ description: "d", code, commandId: null, ctx, guildId: "g1", ownerId })).id;
  /** A member's message, from the gateway. */
  const member = (fields: Record<string, unknown> = {}) =>
    discord.gateway({ id: String(Math.floor(Math.random() * 1e15) + 1e17), author: { id: "300000000000000003", bot: false }, ...fields });
  return { client, store, posts, manager, start, member, seen, ctx, ...discord };
}

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
/** A task that notes each message it hears: who wrote it (by name for a persona), what it says, and its run's chain. */
const LISTENER = (opts = "") =>
  `task.on("messageCreate", (m) => ctx.seen.push([task.id, m.author.username ?? m.author.id, m.content, ctx.chain().origin, ctx.chain().depth])${opts});`;
const HEARS_HERALD = LISTENER(", { herald: true }");
const inFlight = (posts: PostOrigins) => (posts as any).inFlight.size as number;

test("a listener with { herald: true } hears Herald's posts and its personas', a hop along; one without hears neither; both hear members", async () => {
  const { start, seen, ctx, member } = setup();
  const hearing = await start(HEARS_HERALD);
  const deaf = await start(LISTENER());
  // A decree's posts (no task's code), as Herald and as Viv: heard one hop on from a chain's start.
  await ctx.say("hear ye");
  await ctx.as("Viv", "woof");
  await settle();
  member({ content: "hello" });
  expect(seen).toEqual([
    [hearing, "bot", "hear ye", null, 1],
    [hearing, "Viv", "woof", null, 1],
    [hearing, "300000000000000003", "hello", null, 0],
    [deaf, "300000000000000003", "hello", null, 0],
  ]);
});

test("a task never hears its own posts, made in a channel, as a persona, as an interaction's reply or follow-up; others hear them", async () => {
  const { start, seen, member } = setup();
  const poster = await start(`${HEARS_HERALD}
    task.on("messageCreate", async (m) => {
      if (m.content !== "go") return;
      await ctx.say("a");
      await ctx.as("Viv", "b");
      await ctx.reply("222222222222222222", "c");
      await ctx.followUp("d");
    });`);
  const other = await start(HEARS_HERALD);
  member({ content: "go" });
  await settle(80);
  const heard = (id: string) => seen.filter((s) => (s as unknown[])[0] === id).map((s) => (s as unknown[]).slice(1));
  expect(heard(poster)).toEqual([["300000000000000003", "go", null, 0]]); // the member's, and none of its own
  expect(heard(other)).toEqual([
    ["300000000000000003", "go", null, 0],
    ["bot", "a", poster, 1],
    ["Viv", "b", poster, 1],
    ["bot", "c", poster, 1],
    ["Herald", "d", poster, 1], // a follow-up comes through the application's webhook, by its name
  ]);
});

test("two characters answering each other stop at the hop limit, the next post said once in its poster's log", async () => {
  const { start, seen, ctx } = setup();
  const lines: { scope: string | null; text: string }[] = [];
  const off = bus.on("log", (e) => void (e.level === "warn" && lines.push({ scope: e.scope, text: e.text })));
  await start(`task.on("messageCreate", async (m) => {
    if (m.author.username !== "Rex") return;
    ctx.seen.push(["Viv", ctx.chain().depth]);
    await ctx.as("Viv", "woof");
  }, { herald: true });`);
  const rex = await start(`task.on("messageCreate", async (m) => {
    if (m.author.username !== "Viv") return;
    ctx.seen.push(["Rex", ctx.chain().depth]);
    await ctx.as("Rex", "meow");
  }, { herald: true });`);
  await ctx.as("Viv", "woof"); // a decree starts it
  await settle(150);
  off();
  expect(seen).toEqual([
    ["Rex", 1],
    ["Viv", 2],
    ["Rex", 3],
  ]);
  expect(lines).toEqual([
    { scope: `task ${rex}`, text: expect.stringMatching(/^A post \(message \d+\) to tasks hearing Herald's dropped:/) },
  ]);
  expect(lines[0]!.text).toEndWith(droppedLine("").trim());
});

test("a post the gateway tells of before Discord answers is held for the requests in flight, then heard from the right task", async () => {
  const { start, seen, member, state, release, posts } = setup(1000);
  state.gateway = "before";
  state.hold = true;
  const poster = await start(`task.on("messageCreate", (m) => { if (m.content === "go") ctx.say("first"); });`);
  const other = await start(HEARS_HERALD);
  member({ content: "go" });
  await settle();
  expect(inFlight(posts)).toBe(1);
  expect(seen.filter((s) => (s as unknown[])[2] === "first")).toEqual([]); // held
  release();
  await settle();
  expect(seen.filter((s) => (s as unknown[])[2] === "first")).toEqual([[other, "bot", "first", poster, 1]]);
  expect(inFlight(posts)).toBe(0);
});

test("a post Herald can't trace is never heard: not with nothing in flight, nor after the wait, nor when the cap passes", async () => {
  const { start, seen, gateway, state, ctx, posts } = setup(60);
  await start(HEARS_HERALD);
  gateway({ id: "700000000000000001", author: { id: "bot", bot: true }, content: "stray" });
  await settle();
  expect(seen).toEqual([]); // nothing to wait for, and unknown: not heard

  state.hold = true;
  state.gateway = "never";
  void ctx.say("stuck").catch(() => {});
  await settle(5);
  expect(inFlight(posts)).toBe(1);
  gateway({ id: "700000000000000002", author: { id: "bot", bot: true }, content: "unknown" });
  await settle(120); // the cap passes
  expect(seen).toEqual([]);
});

test("a post Herald can't trace is noted at debug level for each task that would have heard it, by ids alone", async () => {
  const { start, gateway } = setup(60);
  const lines: { level: string; scope: string | null; text: string }[] = [];
  const off = bus.on("log", (e) => void lines.push({ level: e.level, scope: e.scope, text: e.text }));
  setLogLevel("debug");
  try {
    const hearing = await start(HEARS_HERALD);
    await start(LISTENER()); // doesn't hear Herald: nothing to say
    gateway({ id: "700000000000000001", author: { id: "bot", bot: true }, content: "secret words" });
    gateway({ id: "not an id\nFAKE LINE", author: { id: "bot", bot: true }, content: "more" });
    await settle();
    expect(lines.filter((l) => l.text.includes("wasn't heard"))).toEqual([
      {
        level: "debug",
        scope: `task ${hearing}`,
        text: "Herald's post (message 700000000000000001) wasn't heard: Herald doesn't know which code posted it",
      },
      {
        level: "debug",
        scope: `task ${hearing}`,
        text: "Herald's post (message ?) wasn't heard: Herald doesn't know which code posted it",
      },
    ]);
  } finally {
    setLogLevel("info");
    off();
  }
});

test("a decree's post is still heard at depth 1, being known: Herald notes every post, a task's or not", async () => {
  const { start, seen, ctx, posts } = setup();
  const hearing = await start(HEARS_HERALD);
  await ctx.say("hear ye");
  await settle();
  expect(seen).toEqual([[hearing, "bot", "hear ye", null, 1]]);
  expect(posts.size).toBe(1);
});

test("ordinary members' messages are never held, even with posts in flight, for listeners that hear Herald and those that don't", async () => {
  const { start, seen, member, state, ctx, posts, release } = setup(1000);
  const hearing = await start(HEARS_HERALD);
  const deaf = await start(LISTENER());
  state.hold = true;
  void ctx.say("pending");
  await settle(5);
  expect(inFlight(posts)).toBe(1);
  member({ content: "hi" });
  expect(seen.map((s) => (s as unknown[])[0])).toEqual([hearing, deaf]); // at once, both
  release();
});

test("a request the guard refuses is never noted nor waited for; one Discord refuses lets those waiting go at once", async () => {
  const { start, ctx, posts, state, release } = setup(2000);
  await start(HEARS_HERALD);
  const watched = spyOn(posts, "watch");
  await expect(ctx.say("no", BLOCKED)).rejects.toThrow();
  expect([watched.mock.calls.length, inFlight(posts)]).toEqual([0, 0]); // refused before it reached the hook
  watched.mockRestore();

  state.hold = true;
  state.refuse = true;
  state.gateway = "never";
  const refused = ctx.say("refused").catch((e: Error) => e.message);
  await settle(5);
  const waiting = posts.originOf({ id: "700000000000000004", guildId: "g1" }) as Promise<unknown>;
  const at = Date.now();
  release();
  expect(await refused).toContain("Missing Permissions");
  expect(await waiting).toBeNull(); // let go when the refusal came, long before the cap, and still unknown
  expect(Date.now() - at).toBeLessThan(500);
  expect([posts.size, inFlight(posts)]).toEqual([0, 0]);
});

test("after a wait, each listener runs as its own task's owner under its own log scope, never as the poster", async () => {
  const { start, seen, member, state, release } = setup(1000);
  state.gateway = "before";
  state.hold = true;
  await start(`task.on("messageCreate", (m) => { if (m.content === "go") ctx.say("from Colden's task"); });`, "c1");
  const NOTING = `task.on("messageCreate", (m) => { if (m.content === "from Colden's task") ctx.seen.push([task.id, ...ctx.who()]); }, { herald: true });`;
  const monarchs = await start(NOTING);
  const zeds = await start(NOTING, "c2");
  member({ content: "go" });
  await settle();
  release();
  await settle();
  expect(seen).toEqual([
    [monarchs, null, `task ${monarchs}`],
    [zeds, "c2", `task ${zeds}`],
  ]);
});

test("{ herald: true } is only for messageCreate, and options are checked; a listener hearing Herald goes with its task", async () => {
  const ctx = {
    results: [] as string[],
    tries(fn: () => void) {
      try {
        fn();
        ctx.results.push("ok");
      } catch (err) {
        ctx.results.push((err as Error).message);
      }
    },
  };
  const { client, manager } = setup();
  (manager as any).deps.taskCtx = async () => ctx;
  const { id } = await manager.create({
    description: "d",
    code: `
      ctx.tries(() => task.on("messageCreate", () => {}, { herald: true }));
      ctx.tries(() => task.on("messageCreate", () => {}, { herald: false }));
      ctx.tries(() => task.on("messageReactionAdd", () => {}, { herald: true }));
      ctx.tries(() => task.on("task:x", () => {}, { herald: true }));
      ctx.tries(() => task.on("messageCreate", () => {}, { herald: "yes" }));
      ctx.tries(() => task.on("messageCreate", () => {}, "herald"));`,
    commandId: null,
    ctx: ctx as never,
    guildId: "g1",
  });
  expect(ctx.results).toEqual([
    "ok",
    "ok",
    'Only "messageCreate" can hear Herald\'s own posts ({ herald: true }), not "messageReactionAdd".',
    'Only "messageCreate" can hear Herald\'s own posts ({ herald: true }), not "task:x".',
    "task.on's `herald` option is true or false.",
    "task.on's options are an object: { herald: true }.",
  ]);
  expect([client.listenerCount("messageCreate"), manager.pulse(id)!.hearsHerald, manager.list()[0]!.hearsHerald]).toEqual([2, true, true]);
  await manager.update(id, { code: `task.on("messageCreate", () => {});` });
  expect([client.listenerCount("messageCreate"), manager.pulse(id)!.hearsHerald]).toEqual([1, false]);
  manager.cancel(id);
  expect(client.listenerCount("messageCreate")).toBe(0);
});

test("the posts noted are bounded: the oldest go first", () => {
  const posts = new PostOrigins();
  const by: Chain = { task: "tbell", origin: null, depth: 0 };
  for (let i = 0; i < 5100; i++) posts.watch({ kind: "reply", interactionId: String(i) }, by, new Promise(() => {}));
  expect(posts.size).toBe(5000);
  const origin = (id: string) => posts.originOf({ interactionMetadata: { id } });
  expect([origin("5099"), origin("100")]).toEqual([by, by]);
  expect(origin("99")).toBeInstanceOf(Promise); // forgotten: it would wait for what's in flight
  expect(START.task).toBeNull();
});

test("posts are noted by route: a channel post, a webhook post (persona or follow-up), an interaction's reply; nothing else", () => {
  expect(postOf({ method: "POST", fullRoute: `/channels/${CHANNEL}/messages` })).toEqual({ kind: "message" });
  expect(postOf({ method: "post", fullRoute: `/webhooks/${PERSONA_HOOK}/tok` })).toEqual({ kind: "message" });
  expect(postOf({ method: "POST", fullRoute: "/interactions/222/itok/callback" })).toEqual({ kind: "reply", interactionId: "222" });
  for (const [method, fullRoute] of [
    ["GET", `/channels/${CHANNEL}/messages`],
    ["PATCH", `/webhooks/${PERSONA_HOOK}/tok/messages/@original`],
    ["POST", `/channels/${CHANNEL}/messages/1/crosspost`],
    ["PUT", `/channels/${CHANNEL}/messages/1/reactions/x/@me`],
    ["POST", `/channels/${CHANNEL}/typing`],
  ])
    expect(postOf({ method: method!, fullRoute: fullRoute! })).toBeNull();
});

test("Herald's system messages are never heard, so a task pinning each of Herald's posts runs once, not forever", async () => {
  const { start, seen, ctx } = setup();
  const pinner = await start(`task.on("messageCreate", async (m) => {
    ctx.seen.push([task.id, m.content, ctx.chain().depth]);
    await ctx.pin(m.id);
  }, { herald: true });`);
  await ctx.say("pin me");
  await settle(80);
  expect(seen).toEqual([[pinner, "pin me", 1]]); // its pin's "pinned a message" isn't heard
});

test("a system message of Herald's isn't heard even when Herald knows which code posted it", async () => {
  const { start, seen, gateway, ctx, state } = setup();
  await start(HEARS_HERALD);
  state.gateway = "never";
  await ctx.say("known");
  gateway({ ...state.posted.at(-1)!, system: true });
  await settle();
  expect(seen).toEqual([]);
});

test("a forum post's starter is known: the task that opened it doesn't hear it, another does, a hop along", async () => {
  const { start, seen, member } = setup();
  const opener = await start(`${HEARS_HERALD} task.on("messageCreate", (m) => { if (m.content === "open") ctx.forum("a new post"); });`);
  const other = await start(HEARS_HERALD);
  member({ content: "open" });
  await settle(60);
  const starters = seen.filter((s) => (s as unknown[])[2] === "a new post");
  expect(starters).toEqual([[other, "bot", "a new post", opener, 1]]);
});

test("Herald's posts outside a server (its DMs) are never heard, though known; a member's DM still is", async () => {
  const { start, seen, gateway, ctx, member, state } = setup();
  const hearing = await start(HEARS_HERALD);
  state.gateway = "never";
  await ctx.say("your decree failed"); // known to Herald...
  gateway({ ...state.posted.at(-1)!, guildId: null }); // ...but posted in a DM
  member({ guildId: null, content: "a member's DM" });
  await settle();
  expect(seen).toEqual([[hearing, "300000000000000003", "a member's DM", null, 0]]);
});

test("a listener hearing Herald's posts hears neither another server's members nor Herald's posts there", async () => {
  const { start, seen, gateway, member, ctx, state } = setup();
  await start(HEARS_HERALD);
  member({ guildId: "g2", content: "elsewhere" });
  state.gateway = "never";
  await ctx.say("known, but in g2");
  const [posted] = state.posted.slice(-1);
  gateway({ ...posted!, guildId: "g2" });
  await settle();
  expect(seen).toEqual([]);
});

test("a Herald message faked by running code goes in the faker's chain and context, its origin never looked up", async () => {
  const { start, seen, member, state, ctx } = setup();
  const hearing = await start(`task.on("messageCreate", (m) => {
    if (m.content === "post") return void ctx.say("mine");
    ctx.seen.push([task.id, m.content, ctx.chain().origin, ctx.chain().depth, ...ctx.who()]);
  }, { herald: true });`);
  const relay = await start(`task.on("messageCreate", (m) => { if (m.content === "go") task.emit("go"); });`);
  await start(`task.on("task:go", () => ctx.fake({ id: ctx.fakeId, author: { id: "bot", bot: true }, content: "faked" }));`, "c1");
  member({ content: "post" });
  await settle();
  ctx.fakeId = state.posted.at(-1)!.id; // the id of the listener's own post: a fake mustn't pass for it, nor mute it
  seen.length = 0;
  member({ content: "go" });
  await settle();
  const faked = seen.filter((s) => (s as unknown[])[1] === "faked");
  expect(faked).toEqual([[hearing, "faked", relay, 1, "c1", `task ${hearing}`]]); // the faker's chain, run as the faker (phase 1)

  // A decree's code faking one (in its work scope, at a chain's start) is a fake too: never taken for the post it names.
  seen.length = 0;
  workScope.run("cmd 9", () => ctx.fake({ id: ctx.fakeId, author: { id: "bot", bot: true }, content: "faked" }));
  await settle();
  expect(seen.filter((s) => (s as unknown[])[1] === "faked")).toEqual([[hearing, "faked", null, 0, null, `task ${hearing}`]]);
});

test("a courtier's task's listener, which Herald's listener guard runs as the courtier, still learns who posted what it hears", async () => {
  class GuardedClient extends EventEmitter {}
  installListenerGuard(GuardedClient.prototype);
  const { start, seen, member, state, release } = setup(1000, new GuardedClient());
  state.gateway = "before";
  state.hold = true;
  const poster = await start(`task.on("messageCreate", (m) => { if (m.content === "go") ctx.say("from Colden's task"); });`, "c1");
  const zeds = await start(
    `task.on("messageCreate", (m) => { if (m.content === "from Colden's task") ctx.seen.push([task.id, ctx.chain().origin, ctx.chain().depth, ...ctx.who()]); }, { herald: true });`,
    "c2",
  );
  member({ content: "go" });
  await settle();
  release();
  await settle();
  expect(seen).toEqual([[zeds, poster, 1, "c2", `task ${zeds}`]]);
});

test("a second reply to an interaction, refused, leaves the first's note: its task still never hears its own reply", async () => {
  const { start, seen, member, state, gateway } = setup();
  const first = await start(
    `${HEARS_HERALD} task.on("messageCreate", async (m) => { if (m.content === "a") await ctx.reply("333333333333333333", "first"); });`,
  );
  await start(
    `task.on("messageCreate", async (m) => { if (m.content === "b") await ctx.reply("333333333333333333", "second").catch(() => {}); });`,
  );
  const other = await start(HEARS_HERALD);
  state.gateway = "never"; // the first reply's message comes after the second reply was refused
  member({ content: "a" });
  await settle();
  const reply = state.posted.at(-1)!;
  member({ content: "b" }); // Discord refuses it: the interaction was answered
  await settle();
  gateway(reply);
  await settle();
  const replies = seen.filter((s) => (s as unknown[])[2] === "first");
  expect(replies).toEqual([[other, "bot", "first", first, 1]]);
});

test("a request that never settles stops counting as in flight after a while", async () => {
  const posts = new PostOrigins(1000, 30);
  posts.watch({ kind: "message" }, START, new Promise(() => {}));
  expect(inFlight(posts)).toBe(1);
  await settle(50);
  expect(inFlight(posts)).toBe(0);
  expect(posts.originOf({ id: "1" })).toBeNull(); // nothing to wait for, so no waiting the cap
});

test("a post past the hop limit is said once, however many tasks would have heard it", async () => {
  const { start, ctx } = setup();
  const lines: string[] = [];
  const off = bus.on("log", (e) => void (e.level === "warn" && lines.push(e.text)));
  const answer = (from: string, as: string) =>
    `task.on("messageCreate", async (m) => { if (m.author.username === "${from}") await ctx.as("${as}", "${as.toLowerCase()}!"); }, { herald: true });`;
  await start(answer("Rex", "Viv"));
  await start(answer("Viv", "Rex"));
  await start(`task.on("messageCreate", () => {}, { herald: true });`); // hears all of them too
  await ctx.as("Viv", "woof");
  await settle(150);
  off();
  expect(lines.filter((l) => l.startsWith("A post (message"))).toHaveLength(1);
});
