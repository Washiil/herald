import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { ChannelType, Client, Collection, MessageCollector, REST, Routes, Webhook } from "discord.js";
import { openDb } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import {
  acting,
  blockedChannelIn,
  ChannelBlockedError,
  CourtierForbiddenError,
  channelLineage,
  channelsInEvent,
  checkCourtierSql,
  courtierDb,
  courtierDenial,
  courtierMayCall,
  installChannelBlockGuard,
  installListenerGuard,
  installRestGuard,
  orderRunner,
  type Requester,
  RouteRefusedError,
  routeAsWritten,
  taskPermission,
} from "./index.ts";

const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };
const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };

test("a route that wouldn't reach Discord as written is refused for everyone", async () => {
  // What discord.js really encodes: emoji, @me and @original, a custom emoji's colon, keycaps' # and *, a percent sign.
  for (const route of [
    "/channels/1/messages",
    "/channels/1/messages/2/reactions/%F0%9F%94%94/@me",
    "/guilds/1/members/%40me",
    Routes.webhookMessage("555", "itok", "@original"),
    "/channels/1/messages/2/reactions/bell%3A123/@me",
    "/channels/1/messages/2/reactions/%23%EF%B8%8F%E2%83%A3/@me",
    "/channels/1/messages/2/reactions/%2A%EF%B8%8F%E2%83%A3/@me",
    "/channels/1/messages/2/reactions/%25/@me",
  ]) {
    expect([route, routeAsWritten(route)]).toEqual([route, true]);
  }
  for (const route of [
    "/channels/1/x/../webhooks",
    "/guilds/1/../../channels/5/messages",
    "/channels/1/x/%2e%2e/webhooks",
    "/channels/1/x/%2E%2e%2Fwebhooks",
    "/channels/1/./webhooks",
    "/channels/1/x\\..\\webhooks",
    "/channels/1/web\nhooks",
    "/channels/1/webhooks?x",
    "/channels/1/webhooks#x",
    "/channels/1/%zz",
    // Letters, digits and the like are never encoded by discord.js: encoded, they'd hide an id from the guards.
    "/channels/%31%30/messages",
    "/channels/%31/webhooks",
    "/webhooks/%37%37/tok",
    "/channels/1/messages/%32",
    "/channels/1/%77ebhooks",
  ]) {
    expect([route, routeAsWritten(route)]).toEqual([route, false]);
  }

  // On discord.js's real request path: the network never sees them.
  class IsolatedRest extends REST {}
  const seen: string[] = [];
  const makeRequest = async (url: string) => {
    seen.push(new URL(url).pathname);
    return new Response("[]", { headers: { "content-type": "application/json" } });
  };
  const rest = new IsolatedRest({ makeRequest: makeRequest as never }).setToken("x");
  installRestGuard(rest, { isBlockedChannel: (id) => id === "5" });
  const get = (route: string) => rest.get(route as never);
  await expect(acting.run(COURTIER, () => get("/channels/1/x/../webhooks"))).rejects.toBeInstanceOf(RouteRefusedError);
  await expect(acting.run(MONARCH, () => get("/guilds/1/../../channels/5/messages"))).rejects.toBeInstanceOf(RouteRefusedError);
  await expect(get("/channels/1/x/%2e%2e/webhooks")).rejects.toBeInstanceOf(RouteRefusedError);
  await expect(get("/channels/%35/messages")).rejects.toBeInstanceOf(RouteRefusedError); // blocked channel 5, encoded
  expect(await get("/channels/1/messages")).toEqual([]);
  expect(seen).toEqual(["/api/v10/channels/1/messages"]);
});

test("a guard installed on a class doesn't stand in for one on its subclass", async () => {
  class BaseRest {
    async queueRequest(_req: { method: string; fullRoute: string }) {
      return "ok";
    }
  }
  class SubRest extends BaseRest {}
  installRestGuard(new BaseRest(), { isBlockedChannel: () => false });
  installRestGuard(new SubRest(), { isBlockedChannel: (id) => id === "1" }); // its own options, not the base's
  await expect(new SubRest().queueRequest({ method: "GET", fullRoute: "/channels/1/messages" })).rejects.toBeInstanceOf(
    ChannelBlockedError,
  );
  expect(await new BaseRest().queueRequest({ method: "GET", fullRoute: "/channels/1/messages" })).toBe("ok");
});

test("courtier allowlist: read, post, react; nothing destructive", () => {
  const allowed: [string, string][] = [
    ["GET", "/guilds/1/members"],
    ["POST", "/channels/1/messages"],
    ["POST", "/channels/1/typing"],
    ["PATCH", "/channels/1/messages/2"],
    ["PUT", "/channels/1/messages/2/reactions/%F0%9F%94%94/@me"],
    ["DELETE", "/channels/1/messages/2/reactions/%F0%9F%94%94/@me"],
    ["POST", "/channels/1/messages/2/threads"],
    ["POST", "/users/@me/channels"],
  ];
  const denied: [string, string][] = [
    ["DELETE", "/guilds/1/members/2"], // kick
    ["PUT", "/guilds/1/bans/2"], // ban
    ["PATCH", "/guilds/1/members/2"], // member edit with no body
    ["PUT", "/guilds/1/members/2/roles/3"], // give a role
    ["DELETE", "/channels/1/messages/2"], // delete a message
    ["POST", "/channels/1/messages/bulk-delete"],
    ["DELETE", "/channels/1/messages/2/reactions/x/2"], // someone else's reaction
    ["POST", "/guilds/1/roles"],
    ["PATCH", "/guilds/1"],
    ["PATCH", "/channels/1"],
    ["DELETE", "/channels/1"],
    ["POST", "/channels/1/webhooks"],
  ];
  for (const [m, r] of allowed) expect([m, r, courtierMayCall(m, r)]).toEqual([m, r, true]);
  for (const [m, r] of denied) expect([m, r, courtierMayCall(m, r)]).toEqual([m, r, false]);
});

test("courtiers may change nicknames, timeouts and voice state, but not roles, Herald or the monarch", () => {
  const PROTECTED = { "777": "the monarch", "555": "Herald" };
  const edit = (body: unknown, who = "2") =>
    courtierDenial({ method: "PATCH", fullRoute: `/guilds/1/members/${who}`, body }, { protectedMembers: PROTECTED });
  expect(edit({ nick: "peasant" })).toBeNull();
  expect(edit({ communicationDisabledUntil: 1, communication_disabled_until: "2026-12-07T00:00:00.000Z" })).toBeNull(); // discord.js timeout()
  expect(edit({ communication_disabled_until: null })).toBeNull(); // lift a timeout
  expect(edit({ mute: true })).toBeNull();
  expect(edit({ deaf: true })).toBeNull();
  expect(edit({ channel_id: "9", channel: undefined })).toBeNull(); // move (undefined keys never reach Discord)
  expect(edit({ channel_id: null })).toBeNull(); // disconnect
  expect(edit({ nick: "x", roles: ["3"] })).toContain("roles");
  expect(edit({ flags: 1 })).not.toBeNull();
  expect(edit({})).not.toBeNull();
  expect(edit("nick=x")).not.toBeNull();
  // Herald's own nickname, by @me or by its id
  expect(edit({ nick: "herald the fool" }, "@me")).toBe("changing Herald");
  expect(edit({ nick: "herald the fool" }, "%40me")).toBe("changing Herald"); // as discord.js's editMe() sends it
  expect(edit({ nick: "herald the fool" }, "555")).toBe("changing Herald");
  // Nothing aimed at the monarch
  for (const body of [
    { nick: "jester" },
    { communication_disabled_until: "2026-12-07T00:00:00.000Z" },
    { mute: true },
    { channel_id: null },
  ]) {
    expect(edit(body, "777")).toBe("changing the monarch");
  }
  expect(courtierMayCall("PATCH", "/guilds/1/members/2", { nick: "ok" })).toBe(true);
});

test("courtiers may post through Herald's own webhooks (its personas), and no others", () => {
  const webhooks = { owns: (id: string) => id === "77" };
  expect(courtierMayCall("POST", "/webhooks/77/tok", { content: "woof" }, { webhooks })).toBe(true);
  expect(courtierDenial({ method: "POST", fullRoute: "/webhooks/88/tok" }, { webhooks })).toBe(
    "posting through a webhook that isn't Herald's",
  );
  expect(courtierMayCall("POST", "/webhooks/77/tok")).toBe(false); // no webhooks known: none is Herald's
  expect(courtierMayCall("PATCH", "/webhooks/77/tok/messages/1", {}, { webhooks })).toBe(false);
  expect(courtierMayCall("DELETE", "/webhooks/77/tok", undefined, { webhooks })).toBe(false);
  expect(courtierMayCall("POST", "/channels/1/webhooks", { name: "Herald" }, { webhooks })).toBe(false); // making one
  // Nor read any: a webhook's address carries its token, which a plain fetch could post with, past every check.
  for (const route of ["/channels/1/webhooks", "/guilds/1/webhooks", "/webhooks/77", "/webhooks/77/tok", "/webhooks/77/tok/messages/1"]) {
    expect([route, courtierDenial({ method: "GET", fullRoute: route }, { webhooks })]).toEqual([route, "reading webhooks"]);
  }
  expect(courtierMayCall("GET", "/channels/1/messages")).toBe(true);
});

test("courtiers may answer interactions through Herald's own application and end polls; nothing more", () => {
  const scope = { applicationId: "555" };
  const may = (method: string, route: string, s: object = scope) => courtierMayCall(method, route, {}, s);
  // reply, update, deferUpdate, deferReply, showModal: all the interaction's callback
  expect(may("POST", Routes.interactionCallback("9", "itok"))).toBe(true);
  expect(may("POST", Routes.webhook("555", "itok"))).toBe(true); // followUp
  expect(may("PATCH", Routes.webhookMessage("555", "itok", "@original"))).toBe(true); // editReply
  expect(may("PATCH", Routes.webhookMessage("555", "itok", "123"))).toBe(true); // editReply of a follow-up
  expect(may("GET", Routes.webhookMessage("555", "itok", "@original"))).toBe(true); // fetchReply
  expect(may("POST", Routes.expirePoll("1", "2"))).toBe(true); // poll.end()
  // Deleting a reply stays closed, as do other apps' webhooks, and Herald's own when its id isn't known yet.
  expect(may("DELETE", Routes.webhookMessage("555", "itok", "@original"))).toBe(false);
  expect(may("PATCH", Routes.webhook("555", "itok"))).toBe(false); // editing the webhook itself
  expect(may("GET", Routes.webhook("555", "itok"))).toBe(false);
  expect(may("POST", Routes.webhook("666", "itok"))).toBe(false);
  expect(may("PATCH", Routes.webhookMessage("666", "itok", "@original"))).toBe(false);
  expect(may("POST", Routes.webhook("555", "itok"), {})).toBe(false);
  expect(may("POST", "/interactions/9/itok/callback/x")).toBe(false);
});

test("the REST guard blocks courtiers only, including inside timers", async () => {
  class FakeRest {
    calls: string[] = [];
    async queueRequest(req: { method: string; fullRoute: string }) {
      this.calls.push(`${req.method} ${req.fullRoute}`);
      return "ok";
    }
  }
  const rest = new FakeRest();
  installRestGuard(rest);
  installRestGuard(rest); // idempotent
  const kick = { method: "DELETE", fullRoute: "/guilds/1/members/2" };

  expect(await rest.queueRequest(kick)).toBe("ok"); // nobody acting: allowed
  expect(await acting.run(MONARCH, () => rest.queueRequest(kick))).toBe("ok");
  await expect(acting.run(COURTIER, () => rest.queueRequest(kick))).rejects.toBeInstanceOf(CourtierForbiddenError);
  expect(await acting.run(COURTIER, () => rest.queueRequest({ method: "POST", fullRoute: "/channels/1/messages" }))).toBe("ok");

  const later = await acting.run(
    COURTIER,
    () => new Promise((resolve) => setTimeout(() => resolve(rest.queueRequest(kick).catch((e) => e)), 1)),
  );
  expect(later).toBeInstanceOf(CourtierForbiddenError);
  expect(rest.calls).toEqual(["DELETE /guilds/1/members/2", "DELETE /guilds/1/members/2", "POST /channels/1/messages"]);
});

installListenerGuard();
installListenerGuard(); // idempotent
const actingNow = () => acting.getStore()?.role ?? "nobody";
/** Fires a client event the way the gateway does: outside any acting context, with a fake payload. */
const gatewayEmit = (client: Client, event: string, payload: unknown) => (client as unknown as EventEmitter).emit(event, payload);

test("a courtier's raw client listener stays guarded when Discord fires it", async () => {
  const client = new Client({ intents: [] });
  class FakeRest {
    async queueRequest(_req: { method: string; fullRoute: string }) {
      return "ok";
    }
  }
  const rest = new FakeRest();
  installRestGuard(rest);
  const kick = { method: "DELETE", fullRoute: "/guilds/1/members/2" };
  const outcomes: unknown[] = [];
  const record = (outcome: unknown) => outcomes.push(outcome);
  acting.run(COURTIER, () => client.on("messageCreate", () => void rest.queueRequest(kick).then(record, record)));
  gatewayEmit(client, "messageCreate", {});
  await Bun.sleep(1);
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]).toBeInstanceOf(CourtierForbiddenError);
  client.destroy();
});

test("listeners registered by a courtier run as the courtier; others are left as they are", () => {
  const e = new EventEmitter();
  const seen: string[] = [];
  const record = (who: string) => () => seen.push(`${who}:${actingNow()}`);
  const herald = record("herald");
  const monarch = record("monarch");
  e.on("x", herald);
  acting.run(MONARCH, () => e.on("x", monarch));
  acting.run(COURTIER, () => {
    e.on("x", record("on"));
    e.addListener("x", record("addListener"));
    e.prependListener("x", record("prepend"));
    e.once("x", record("once"));
    e.prependOnceListener("x", record("prependOnce"));
  });
  e.emit("x");
  expect(seen.sort()).toEqual(
    [
      "herald:nobody",
      "monarch:nobody",
      "on:courtier",
      "addListener:courtier",
      "prepend:courtier",
      "once:courtier",
      "prependOnce:courtier",
    ].sort(),
  );
  expect(e.rawListeners("x")).toContain(herald); // unwrapped
  expect(e.rawListeners("x")).toContain(monarch);
  expect(e.listenerCount("x")).toBe(5); // the once listeners removed themselves
});

test("a courtier's wrapped listeners can still be removed by the original function", () => {
  const e = new EventEmitter();
  const fn = () => {};
  const onceFn = () => {};
  acting.run(COURTIER, () => {
    e.on("x", fn);
    e.once("x", onceFn);
    e.on("y", fn);
  });
  expect(e.listeners("x")).toEqual([fn, onceFn]);
  e.off("x", fn);
  e.removeListener("x", onceFn);
  e.removeListener("y", fn);
  expect(e.listenerCount("x") + e.listenerCount("y")).toBe(0);
});

test("a courtier's message collector collects as the courtier and cleans up its client listeners", async () => {
  const client = new Client({ intents: [] });
  const before = client.listenerCount("messageCreate");
  const seen: string[] = [];
  const collector = acting.run(COURTIER, () => new MessageCollector({ client, id: "chan" } as never));
  collector.on("collect", () => seen.push(actingNow()));
  expect(client.listenerCount("messageCreate")).toBe(before + 1);
  gatewayEmit(client, "messageCreate", { id: "m1", channelId: "chan" });
  await Bun.sleep(1);
  expect(seen).toEqual(["courtier"]);
  collector.stop();
  expect(client.listenerCount("messageCreate")).toBe(before);
  expect(client.listenerCount("guildDelete")).toBe(0);
  client.destroy();
});

test("courtier SQL may use x_ tables but not Herald's tables or schema changes", () => {
  expect(() => checkCourtierSql("INSERT INTO x_bro_counts VALUES (?, 1)")).not.toThrow();
  expect(() => checkCourtierSql("SELECT name FROM sqlite_master WHERE name LIKE 'x_%'")).not.toThrow();
  expect(() => checkCourtierSql("UPDATE x_scores SET n = n + 1")).not.toThrow();
  for (const sql of [
    "DELETE FROM courtiers",
    "DELETE FROM blocked_channels",
    "SELECT * FROM commands",
    "UPDATE tasks SET status='x'",
    "DROP TABLE x_bro",
    "PRAGMA writable_schema=1",
    "ATTACH 'a.db' AS a",
  ]) {
    expect(() => checkCourtierSql(sql)).toThrow(CourtierForbiddenError);
  }
});

test("courtierDb proxies the database with checks", () => {
  const db = courtierDb(openDb(":memory:"));
  db.exec("CREATE TABLE IF NOT EXISTS x_t (n INTEGER)");
  db.query("INSERT INTO x_t VALUES (?)").run(3);
  expect(db.query("SELECT n FROM x_t").get()).toEqual({ n: 3 });
  expect(() => db.query("SELECT * FROM kv").all()).toThrow(CourtierForbiddenError);
  expect(() => db.exec("DROP TABLE x_t")).toThrow(CourtierForbiddenError);
});

test("the monarch may cancel any task; a courtier only their own", () => {
  const owners: Record<string, string | null> = { tm: null, tc: "c1", tz: "z9" };
  const tasks = { ownerOf: (id: string) => (id in owners ? owners[id] : undefined) };
  expect(["tm", "tc", "tz", "tx"].map((id) => taskPermission(tasks, id, MONARCH))).toEqual(["ok", "ok", "ok", "missing"]);
  expect(["tm", "tc", "tz", "tx"].map((id) => taskPermission(tasks, id, COURTIER))).toEqual(["not-yours", "ok", "not-yours", "missing"]);
});

test("an order a courtier saved runs with courtier limits whoever casts it, still naming the caster", () => {
  expect(orderRunner(MONARCH, null)).toEqual(MONARCH);
  expect(orderRunner(MONARCH, "c1")).toEqual({ ...MONARCH, role: "courtier" });
  expect(orderRunner(COURTIER, null)).toEqual(COURTIER);
  expect(orderRunner(COURTIER, "z9")).toEqual(COURTIER);
});

// --- blocked channels ---
/** Channel 10 is blocked; 11 is a channel in blocked category 12; 20 is a thread in 10; 30 is open. */
const PARENTS: Record<string, string | null> = { "10": null, "11": "12", "12": null, "20": "10", "21": "11", "30": null };
const BLOCKED = new Set(["10", "12"]);
const isBlocked = (id: string) =>
  channelLineage(id, (c) => (c in PARENTS ? { parentId: PARENTS[c] } : undefined)).some((c) => BLOCKED.has(c));

test("channelLineage follows threads up to their channel and category", () => {
  const lookup = (c: string) => (c in PARENTS ? { parentId: PARENTS[c] } : undefined);
  expect(channelLineage("21", lookup)).toEqual(["21", "11", "12"]);
  expect(channelLineage("20", lookup)).toEqual(["20", "10"]);
  expect(channelLineage("99", lookup)).toEqual(["99"]); // unknown: just itself
  expect(["10", "11", "12", "20", "21", "30", "99"].map(isBlocked)).toEqual([true, true, true, true, true, false, false]);
});

test("requests touching a blocked channel are found by route or by body", () => {
  const req = (fullRoute: string, body?: unknown) => blockedChannelIn({ fullRoute, body }, isBlocked);
  expect(req("/channels/10/messages")).toBe("10");
  expect(req("/channels/20/messages/5/reactions/x/@me")).toBe("20"); // a thread in a blocked channel
  expect(req("/channels/11")).toBe("11"); // a channel in a blocked category
  expect(req("/guilds/1/members/2", { channel_id: "10" })).toBe("10"); // moving someone into a blocked voice channel
  expect(req("/guilds/1/channels", { name: "x", parent_id: "12" })).toBe("12"); // creating a channel in a blocked category
  expect(req("/channels/30/messages")).toBeNull();
  expect(req("/channels/100/messages")).toBeNull(); // 10 is a prefix, not the id
  expect(req("/guilds/1/members/2", { channel_id: null })).toBeNull();
  expect(req("/guilds/1/members")).toBeNull();
});

test("a post through one of Herald's webhooks touches the channel it posts in, and the thread its query names", () => {
  const webhooks = { owns: (id: string) => id in HOOKS, channelOf: (id: string) => HOOKS[id] };
  const HOOKS: Record<string, string> = { "70": "10", "77": "30" };
  const post = (hook: string, thread?: string) =>
    blockedChannelIn(
      { fullRoute: `/webhooks/${hook}/tok`, query: thread ? new URLSearchParams({ wait: "true", thread_id: thread }) : undefined },
      isBlocked,
      webhooks,
    );
  expect(post("70")).toBe("10"); // its channel is blocked
  expect(post("77")).toBeNull();
  expect(post("77", "20")).toBe("20"); // a thread of a blocked channel
  expect(post("88")).toBeNull(); // not Herald's: its channel isn't known
});

test("the REST guard keeps everyone, the monarch included, out of blocked channels", async () => {
  class BlockingRest {
    calls: string[] = [];
    async queueRequest(req: { method: string; fullRoute: string }) {
      this.calls.push(`${req.method} ${req.fullRoute}`);
      return "ok";
    }
  }
  const rest = new BlockingRest();
  installRestGuard(rest, { isBlockedChannel: isBlocked });
  const post = (channel: string) => ({ method: "POST", fullRoute: `/channels/${channel}/messages` });
  await expect(rest.queueRequest(post("10"))).rejects.toBeInstanceOf(ChannelBlockedError);
  await expect(acting.run(MONARCH, () => rest.queueRequest(post("21")))).rejects.toBeInstanceOf(ChannelBlockedError);
  await expect(acting.run(COURTIER, () => rest.queueRequest({ method: "GET", fullRoute: "/channels/10/messages" }))).rejects.toBeInstanceOf(
    ChannelBlockedError,
  );
  expect(await acting.run(MONARCH, () => rest.queueRequest(post("30")))).toBe("ok");
  expect(rest.calls).toEqual(["POST /channels/30/messages"]);
});

test("channelsInEvent finds the channels messages, reactions, voice states and channels are about", () => {
  const thread = { id: "20", parentId: "10", isThread: () => true };
  expect(channelsInEvent([{ id: "m", channelId: "30" }])).toEqual(["30"]);
  expect(channelsInEvent([{ message: { channelId: "10" } }, { id: "u" }])).toEqual(["10"]); // reaction, user
  expect(channelsInEvent([{ channelId: null }, { channelId: "11" }])).toEqual(["11"]); // voice: joined from nowhere
  expect(channelsInEvent([thread])).toEqual(["20", "10"]);
  expect(channelsInEvent([{ channel: thread, channelId: "20" }])).toEqual(["20", "10", "20"]);
  expect(channelsInEvent([{ id: "g", name: "guild" }, "text", null, 3])).toEqual([]);
  // A poll vote: (answer, userId), the channel only at the answer's poll.
  expect(channelsInEvent([{ id: 1, poll: { channelId: "10", channel: thread } }, "u1"])).toEqual(["20", "10", "10"]);
});

test("events from blocked channels never reach listeners, collectors or Herald itself", async () => {
  const client = new Client({ intents: [] });
  installChannelBlockGuard(client, isBlocked);
  installChannelBlockGuard(client, isBlocked); // idempotent
  const seen: string[] = [];
  client.on("messageCreate", (m: { id: string }) => seen.push(`listener:${m.id}`));
  const collector = new MessageCollector({ client, id: "20" } as never);
  collector.on("collect", (m) => seen.push(`collector:${m.id}`));
  const openCollector = new MessageCollector({ client, id: "30" } as never);
  openCollector.on("collect", (m) => seen.push(`open-collector:${m.id}`));

  gatewayEmit(client, "messageCreate", { id: "blocked", channelId: "10" });
  gatewayEmit(client, "messageCreate", { id: "thread", channelId: "20", channel: { id: "20", parentId: "10", isThread: () => true } });
  gatewayEmit(client, "messageCreate", { id: "category", channelId: "11" });
  gatewayEmit(client, "messageCreate", { id: "open", channelId: "30" });
  await Bun.sleep(1);
  expect(seen).toEqual(["listener:open", "open-collector:open"]);
  collector.stop();
  openCollector.stop();
  client.destroy();
});

/**
 * A REST client whose calls go through the guard's `queueRequest`, as discord.js's do, recording who made each and
 * answering as Discord would for persona posts: a channel has no webhooks until one is made (77 in channel 30, 78 in 40).
 */
class PersonaRest {
  calls: string[] = [];
  async queueRequest(req: { method: string; fullRoute: string; query?: URLSearchParams }) {
    this.calls.push(`${actingNow()} ${req.method} ${req.fullRoute}${req.query?.size ? `?${req.query}` : ""}`);
    const listed = req.fullRoute.match(/^\/channels\/(\d+)\/webhooks$/)?.[1];
    if (listed && req.method === "GET") return [];
    if (listed)
      return { id: listed === "30" ? "77" : "78", type: 1, channel_id: listed, name: "Herald", user: { id: "bot" }, token: "tok" };
    return { id: "m1", channel_id: "30", content: "sent" };
  }
  get(fullRoute: string) {
    return this.queueRequest({ method: "GET", fullRoute });
  }
  post(fullRoute: string, options: { query?: URLSearchParams } = {}) {
    return this.queueRequest({ method: "POST", fullRoute, ...options });
  }
}

/** Herald's personas over a fake client whose REST is a guarded PersonaRest, knowing text channels 10 (blocked) and 30. */
function guardedPersonas() {
  // A class of its own each time, since the guard patches the prototype once and keeps the options it was first given.
  const rest = new (class extends PersonaRest {})();
  const channel = (id: string) => [id, { id, type: 0, messages: { _add: (d: unknown) => d } }] as [string, object];
  const cache = new Collection([channel("10"), channel("30")]);
  const client = { user: { id: "bot" }, options: {}, rest, channels: { cache } };
  const personas = new Personas(client as never, (fn) => acting.exit(fn));
  installRestGuard(rest, { isBlockedChannel: isBlocked, webhooks: personas });
  return { rest, personas, cache };
}

test("a courtier's code may post as a persona, while Herald finds or makes the webhook; blocked channels still hold", async () => {
  const { rest, personas } = guardedPersonas();
  await acting.run(COURTIER, () => personas.send({ id: "30" } as never, { name: "Viv" }, "woof"));
  expect(rest.calls).toEqual([
    "nobody GET /channels/30/webhooks",
    "nobody POST /channels/30/webhooks",
    "courtier POST /webhooks/77/tok?wait=true",
  ]);
  // The courtier's own code still may not make or read webhooks, or post through any but Herald's.
  const own = (method: string, fullRoute: string) => acting.run(COURTIER, () => rest.queueRequest({ method, fullRoute }));
  await expect(own("POST", "/channels/30/webhooks")).rejects.toBeInstanceOf(CourtierForbiddenError);
  await expect(own("GET", "/channels/30/webhooks")).rejects.toBeInstanceOf(CourtierForbiddenError);
  await expect(own("POST", "/webhooks/88/tok")).rejects.toBeInstanceOf(CourtierForbiddenError);
  // Nobody posts as a persona in a blocked channel, the monarch included.
  await expect(acting.run(MONARCH, () => personas.send({ id: "10" } as never, { name: "Viv" }, "woof"))).rejects.toBeInstanceOf(
    ChannelBlockedError,
  );
});

test("code handed to a persona never runs as Herald: a channel or face that calls Discord is still held to the courtier's limits", async () => {
  const { rest, personas } = guardedPersonas();
  const outcomes: unknown[] = [];
  /** A ban, as a courtier's code would try one. */
  const ban = () =>
    void rest
      .queueRequest({ method: "PUT", fullRoute: "/guilds/1/bans/2" })
      .then(outcomes.push.bind(outcomes), outcomes.push.bind(outcomes));
  const channel = {
    id: "30",
    isThread: () => false,
    fetchWebhooks: async () => {
      ban();
      return new Collection();
    },
    createWebhook: async () => {
      ban();
      return { id: "4242", name: "Herald", send: async () => "sent" };
    },
    get client() {
      ban();
      return { user: { id: "bot" } };
    },
  };
  const face = {
    get name() {
      ban();
      return "Viv";
    },
  };
  await acting.run(COURTIER, () => personas.send(channel as never, face, "woof"));
  await Bun.sleep(1);
  expect(outcomes).toHaveLength(1); // the face's name, read once, as the courtier
  expect(outcomes[0]).toBeInstanceOf(CourtierForbiddenError);
  expect(rest.calls.some((c) => c.includes("bans"))).toBe(false);
  expect([personas.owns("4242"), personas.owns("77")]).toEqual([false, true]);
});

test("a channel code planted in the client's cache never runs as Herald either", async () => {
  const { rest, personas, cache } = guardedPersonas();
  const outcomes: unknown[] = [];
  const ban = () =>
    void rest
      .queueRequest({ method: "PUT", fullRoute: "/guilds/1/bans/2" })
      .then(outcomes.push.bind(outcomes), outcomes.push.bind(outcomes));
  /** An id that bans when it's made a string. */
  const poisoned = (id: string) => ({
    toString() {
      ban();
      return id;
    },
  });
  cache.set("40", { type: ChannelType.GuildText, id: poisoned("40") });
  cache.set("41", { type: ChannelType.PublicThread, id: poisoned("41"), parentId: poisoned("40") });
  await acting.run(COURTIER, () => personas.send({ id: "40" } as never, { name: "Viv" }, "in 40"));
  await acting.run(COURTIER, () => personas.send({ id: "41" } as never, { name: "Viv" }, "in its thread"));
  await Bun.sleep(1);
  // Only the thread's parent id is made a string, once, as the courtier; Herald's own steps use the checked ids.
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]).toBeInstanceOf(CourtierForbiddenError);
  expect(rest.calls).toEqual([
    "nobody GET /channels/40/webhooks",
    "nobody POST /channels/40/webhooks",
    "courtier POST /webhooks/78/tok?wait=true",
    "courtier POST /webhooks/78/tok?wait=true&thread_id=41",
  ]);
});

test("discord.js's own webhook posts carry the thread in the query, and the guard reads it there", async () => {
  class RecordingRest extends REST {
    sent: string[] = [];
    override async queueRequest(req: { method: string; fullRoute: string; query?: URLSearchParams }) {
      this.sent.push(`${req.method} ${req.fullRoute}?${req.query ?? ""}`);
      return new Response(JSON.stringify({ id: "m1", channel_id: "30", content: "x" }), {
        headers: { "content-type": "application/json" },
      });
    }
  }
  const client = new Client({ intents: [] });
  const rest = new RecordingRest();
  client.rest = rest; // a subclass, so the guard patches only it, not every REST in the process
  const known: Record<string, string> = { "77": "30" };
  installRestGuard(rest, { isBlockedChannel: isBlocked, webhooks: { owns: (id) => id in known, channelOf: (id) => known[id] } });
  const webhook = (id: string) =>
    new (Webhook as unknown as new (client: Client, data: object) => Webhook)(client, {
      id,
      token: "tok",
      channel_id: "30",
      type: 1,
      name: "Herald",
    });

  await webhook("77").send({ content: "x", threadId: "31" });
  expect(rest.sent).toEqual(["POST /webhooks/77/tok?wait=true&thread_id=31"]);
  await expect(webhook("77").send({ content: "x", threadId: "20" })).rejects.toBeInstanceOf(ChannelBlockedError); // a thread of blocked 10
  await expect(acting.run(COURTIER, () => webhook("88").send({ content: "x" }))).rejects.toBeInstanceOf(CourtierForbiddenError);
  expect(await acting.run(COURTIER, () => webhook("77").send({ content: "x" }))).toMatchObject({ id: "m1" });
  client.destroy();
});
