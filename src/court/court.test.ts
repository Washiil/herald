import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { ChannelType, Client, Collection, DMChannel, MessageCollector, REST, Routes, Webhook } from "discord.js";
import { openDb } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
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
  disconnect,
  installChannelBlockGuard,
  installListenerGuard,
  installRestGuard,
  KeptListenerError,
  listenAsHerald,
  type Requester,
  RouteRefusedError,
  releaseListener,
  routeAsWritten,
  taskPermission,
} from "./index.ts";

const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };
const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };

/** Whether a courtier may make this request (courtierDenial finds nothing against it). */
const mayCall = (method: string, route: string, body?: unknown, scope: Parameters<typeof courtierDenial>[1] = {}) =>
  courtierDenial({ method, fullRoute: route, body }, scope) === null;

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
    // A segment led by a zero that isn't an id: keycap zero's reaction, a token, an invite's or a template's code.
    "/channels/1/messages/2/reactions/0%EF%B8%8F%E2%83%A3/@me",
    Routes.webhook("77", "01aB-c_d"),
    Routes.invite("0451"),
    Routes.template("012345678901"),
    Routes.guildTemplate("1", "0451"),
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
    // Nor is an id led by a zero, which Discord may read as the id without it, a code's neighbours included.
    "/channels/010/messages",
    "/guilds/1/members/0777",
    "/guilds/1/members/00/roles/3",
    "/channels/010/invites",
    "/guilds/0123/templates/0451",
    "/webhooks/077/tok",
    "/invites/0451/target-users/0777", // only the segment right after the code's is spared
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

test("an invite's or a template's code led by a zero is no id: discord.js's calls with one reach Discord", async () => {
  class CodesRest extends REST {}
  const seen: string[] = [];
  const template = { code: "012345678901", name: "t", usage_count: 0, creator_id: "1", creator: { id: "1", username: "u" } };
  const makeRequest = async (url: string, init: { method?: string }) => {
    const { pathname } = new URL(url);
    seen.push(`${init.method} ${pathname.replace("/api/v10", "")}`);
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    const body = pathname.includes("/templates/") ? template : { code: "0451", type: 0 };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  const client = new Client({ intents: [] });
  client.rest = new CodesRest({ makeRequest: makeRequest as never, retries: 0 }).setToken("x");
  installRestGuard(client.rest, { isBlockedChannel: () => false });
  await client.fetchInvite("discord.gg/0451");
  await client.rest.delete(Routes.invite("0451")); // as guild.invites.delete("0451") sends it
  await client.fetchGuildTemplate("012345678901");
  await expect(client.rest.get(Routes.channelInvites("010"))).rejects.toBeInstanceOf(RouteRefusedError); // an id, though
  expect(seen).toEqual(["GET /invites/0451", "DELETE /invites/0451", "GET /guilds/templates/012345678901"]);
  await disconnect(client);
});

test("a body naming payload_json is refused for everyone, as Discord could read it in place of the body checked; uploads go out as ever", async () => {
  class UploadRest extends REST {}
  const seen: string[] = [];
  const makeRequest = async (url: string, init: { method?: string; body?: unknown }) => {
    const sent = init.body instanceof FormData ? [...init.body.keys()].join(", ") : "json";
    seen.push(`${init.method} ${new URL(url).pathname.replace("/api/v10", "")} ${sent}`);
    return new Response(JSON.stringify({ id: "1" }), { headers: { "content-type": "application/json" } });
  };
  const rest = new UploadRest({ makeRequest: makeRequest as never, retries: 0 }).setToken("x");
  installRestGuard(rest, { isBlockedChannel: isBlocked });
  const file = { name: "a.png", data: Buffer.from("png") };
  // A channel edit sent as form fields, one of them payload_json, which would move it into blocked category 12.
  const moved = { files: [file], appendToFormData: true, body: { payload_json: JSON.stringify({ parent_id: "12" }) } };
  await expect(acting.run(MONARCH, () => rest.patch(Routes.channel("30"), moved))).rejects.toThrow(
    'Herald refuses the Discord route "/channels/30": its body names payload_json',
  );
  await expect(rest.post(Routes.channelMessages("30"), { body: { content: "x", payload_json: "{}" } })).rejects.toBeInstanceOf(
    RouteRefusedError,
  );
  // As discord.js sends them: a sticker's fields as form fields, an emoji's image in JSON, a message's files with the
  // payload_json @discordjs/rest builds from the body.
  await rest.post(Routes.guildStickers("1"), {
    appendToFormData: true,
    body: { name: "s", tags: "x", description: "" },
    files: [{ ...file, key: "file" }],
  });
  await rest.post(Routes.guildEmojis("1"), { body: { name: "e", image: "data:image/png;base64,cG5n" } });
  await rest.post(Routes.channelMessages("30"), { body: { content: "hear ye" }, files: [file] });
  expect(seen).toEqual([
    "POST /guilds/1/stickers file, name, tags, description",
    "POST /guilds/1/emojis json",
    "POST /channels/30/messages files[0], payload_json",
  ]);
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
    ["DELETE", Routes.userGuild("1")], // leave the server, as guild.leave() does
    ["DELETE", "/users/%40me/guilds/1"], // the same, @me encoded
  ];
  for (const [m, r] of allowed) expect([m, r, mayCall(m, r)]).toEqual([m, r, true]);
  for (const [m, r] of denied) expect([m, r, mayCall(m, r)]).toEqual([m, r, false]);
});

test("courtiers may change anyone's nickname, timeout and voice state, the monarch's too, but not roles, nor Herald", () => {
  const allowed: unknown[] = [
    { nick: "peasant" },
    { communicationDisabledUntil: 1, communication_disabled_until: "2026-12-07T00:00:00.000Z" }, // discord.js timeout()
    { communication_disabled_until: null }, // lift a timeout
    { mute: true },
    { deaf: true },
    { channel_id: "9", channel: undefined }, // move (undefined keys never reach Discord)
    { channel_id: null }, // disconnect
  ];
  const refused: unknown[] = [{ nick: "x", roles: ["3"] }, { flags: 1 }, {}, "nick=x"];
  const edit = (who: string, body: unknown) =>
    courtierDenial({ method: "PATCH", fullRoute: `/guilds/1/members/${who}`, body }, { heraldId: "555" });
  // Any member, the monarch (777) included
  for (const who of ["2", "777"]) {
    for (const body of allowed) expect([who, body, edit(who, body)]).toEqual([who, body, null]);
    for (const body of refused) expect([who, body, edit(who, body)]).toEqual([who, body, expect.stringContaining("roles")]);
  }
  // Never Herald, by @me (%40me as discord.js's editMe() sends it) or by its id
  for (const who of ["@me", "%40me", "555"]) {
    for (const body of [...allowed, ...refused]) expect([who, body, edit(who, body)]).toEqual([who, body, "changing Herald"]);
  }
  expect(mayCall("PATCH", "/guilds/1/members/2", { nick: "ok" })).toBe(true);
});

test("courtiers may post through Herald's own webhooks (its personas), and no others", () => {
  const webhooks = { owns: (id: string) => id === "77" };
  expect(mayCall("POST", "/webhooks/77/tok", { content: "woof" }, { webhooks })).toBe(true);
  expect(courtierDenial({ method: "POST", fullRoute: "/webhooks/88/tok" }, { webhooks })).toBe(
    "posting through a webhook that isn't Herald's",
  );
  expect(mayCall("POST", "/webhooks/77/tok")).toBe(false); // no webhooks known: none is Herald's
  // Refused, without the token in the refusal: refusals reach Claude, the logs and failure DMs.
  expect(courtierDenial({ method: "PATCH", fullRoute: "/webhooks/77/tok/messages/1", body: {} }, { webhooks })).toBe("PATCH /webhooks/77");
  expect(courtierDenial({ method: "PATCH", fullRoute: "/interactions/9/itok/callback" })).toBe("PATCH /interactions/9");
  expect(mayCall("DELETE", "/webhooks/77/tok", undefined, { webhooks })).toBe(false);
  expect(mayCall("POST", "/channels/1/webhooks", { name: "Herald" }, { webhooks })).toBe(false); // making one
  // Nor read any: a webhook's address carries its token, which a plain fetch could post with, past every check.
  for (const route of ["/channels/1/webhooks", "/guilds/1/webhooks", "/webhooks/77", "/webhooks/77/tok", "/webhooks/77/tok/messages/1"]) {
    expect([route, courtierDenial({ method: "GET", fullRoute: route }, { webhooks })]).toEqual([route, "reading webhooks"]);
  }
  expect(mayCall("GET", "/channels/1/messages")).toBe(true);
});

test("courtiers may answer interactions through Herald's own application and end polls; nothing more", () => {
  const scope = { applicationId: "555" };
  const may = (method: string, route: string, s: object = scope) => mayCall(method, route, {}, s);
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
  await disconnect(client);
});

test("listeners registered during someone's work run in it (a courtier's as the courtier); others are left as they are", () => {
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
      "monarch:monarch", // a decree's raw listener: the monarch's, still
      "on:courtier",
      "addListener:courtier",
      "prepend:courtier",
      "once:courtier",
      "prependOnce:courtier",
    ].sort(),
  );
  expect(e.rawListeners("x")).toContain(herald); // unwrapped
  expect(e.rawListeners("x")).not.toContain(monarch);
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
  await disconnect(client);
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
  // Herald's statuses are its own; the word "statuses" in a courtier's own tables isn't.
  expect(() => db.query("SELECT * FROM herald_statuses").all()).toThrow(CourtierForbiddenError);
  db.exec("CREATE TABLE IF NOT EXISTS x_statuses (statuses TEXT)");
  expect(db.query("SELECT statuses FROM x_statuses").all()).toEqual([]);
  // Likewise the notes Herald keeps on people, and the word "notes".
  expect(() => db.query("SELECT * FROM herald_notes").all()).toThrow(CourtierForbiddenError);
  expect(() => db.run("DELETE FROM herald_notes")).toThrow(CourtierForbiddenError);
  db.exec("CREATE TABLE IF NOT EXISTS x_notes (notes TEXT)");
  db.query("INSERT INTO x_notes (notes) VALUES (?)").run("mine");
  expect(db.query("SELECT notes FROM x_notes").all()).toEqual([{ notes: "mine" }]);
});

test("a courtier's database can't be changed, nor its prototype reached, and its SQL is checked as it runs", () => {
  const raw = openDb(":memory:");
  const query = raw.query;
  const db = courtierDb(raw) as unknown as Record<string, unknown>;
  for (const change of [
    () => (db.query = () => "mine"),
    () => Object.defineProperty(db, "prepare", { value: () => "mine" }),
    () => delete db.exec,
    () => Object.setPrototypeOf(db, {}),
  ])
    expect(change).toThrow(CourtierForbiddenError);
  expect([Object.getPrototypeOf(db), raw.query]).toEqual([null, query]);
  // SQL that turns into something else the second time it's read runs as it was checked.
  let reads = 0;
  const shifty = { toString: () => (reads++ ? "SELECT key FROM kv" : "SELECT 1 AS one") };
  expect((db.query as (sql: unknown) => { all(): unknown[] })(shifty).all()).toEqual([{ one: 1 }]);
  expect(reads).toBe(1);
});

test("a courtier's database gives only what an x_ table needs; the rest of Herald's connection is refused by name", () => {
  const raw = openDb(":memory:");
  const db = courtierDb(raw) as unknown as Record<PropertyKey, any>;
  const refused = ["close", "serialize", "filename", "constructor", "loadExtension", "fileControl", "handle", "clearQueryCache"];
  const hooks = ["function", "aggregate", "onInsert", "onUpdate", "onDelete", "__proto__", "somethingBunAddsLater"];
  for (const name of [...refused, ...hooks]) expect(() => db[name]).toThrow(CourtierForbiddenError);
  expect([db.then, db[Symbol.toPrimitive], db[Symbol.for("nodejs.util.inspect.custom")]]).toEqual([undefined, undefined, undefined]);
  expect(raw.query("SELECT 1 AS ok").get()).toEqual({ ok: 1 }); // Herald's own connection is untouched

  // The workflow the prompt gives: exec, run, query().run/all/get, prepare, and a transaction.
  db.exec("CREATE TABLE IF NOT EXISTS x_bells (who TEXT, n INTEGER)");
  expect(db.run("INSERT INTO x_bells VALUES (?, ?)", "zed", 1)).toEqual({ changes: 1, lastInsertRowid: 1 });
  db.query("INSERT INTO x_bells VALUES (?, ?)").run("una", 2);
  const add = db.prepare("INSERT INTO x_bells VALUES ($who, $n)");
  const ring = db.transaction((rows: { who: string; n: number }[]) => {
    for (const row of rows) add.run({ $who: row.who, $n: row.n });
    return db.inTransaction;
  });
  expect(ring([{ who: "colden", n: 3 }])).toBe(true);
  expect(ring.immediate([{ who: "viv", n: 4 }])).toBe(true);
  expect(db.inTransaction).toBe(false);
  const all = db.query("SELECT who, n FROM x_bells ORDER BY n");
  expect(all.all()).toEqual([
    { who: "zed", n: 1 },
    { who: "una", n: 2 },
    { who: "colden", n: 3 },
    { who: "viv", n: 4 },
  ]);
  expect([db.query("SELECT COUNT(*) AS n FROM x_bells").get(), all.columnNames, all.values()[0]]).toEqual([
    { n: 4 },
    ["who", "n"],
    ["zed", 1],
  ]);
  expect([...all].map((row: { who: string }) => row.who)).toEqual(["zed", "una", "colden", "viv"]); // as a Statement is iterable
  // A statement or a transaction leads nowhere else: no prototype, no native handle, no database.
  expect([Object.getPrototypeOf(all), all.native, all.constructor, Object.isFrozen(all), ring.database, Object.isFrozen(ring)]).toEqual([
    null,
    undefined,
    undefined,
    true,
    undefined,
    true,
  ]);
});

test("the monarch may cancel any task; a courtier only their own", () => {
  const owners: Record<string, string | null> = { tm: null, tc: "c1", tz: "z9" };
  const tasks = { ownerOf: (id: string) => (id in owners ? owners[id] : undefined) };
  expect(["tm", "tc", "tz", "tx"].map((id) => taskPermission(tasks, id, MONARCH))).toEqual(["ok", "ok", "ok", "missing"]);
  expect(["tm", "tc", "tz", "tx"].map((id) => taskPermission(tasks, id, COURTIER))).toEqual(["not-yours", "ok", "not-yours", "missing"]);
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
  // The server's own channels, as guild.setSystemChannel(), setRulesChannel(), setAFKChannel() and the like set them.
  for (const field of [
    "system_channel_id",
    "rules_channel_id",
    "public_updates_channel_id",
    "safety_alerts_channel_id",
    "afk_channel_id",
  ]) {
    expect([field, req("/guilds/1", { [field]: "10" }), req("/guilds/1", { [field]: "30" })]).toEqual([field, "10", null]);
  }
  // Following a channel into a blocked one, as channel.addFollower() does.
  expect([
    req("/channels/30/followers", { webhook_channel_id: "10" }),
    req("/channels/30/followers", { webhook_channel_id: "31" }),
  ]).toEqual(["10", null]);
  // An id written as Discord never writes one counts as blocked: Discord may read "012" as channel 12, a number as JSON
  // sends it, and " 10" as who knows.
  expect(req("/channels/30", { parent_id: "012" })).toBe("012");
  expect(req("/guilds/1/channels", { name: "x", parent_id: 12 })).toBe("12");
  expect(req("/guilds/1/channels", { name: "x", parent_id: 30 })).toBeNull();
  expect(req("/guilds/1/members/2", { channel_id: " 10" })).toBe(" 10");
  expect(req("/guilds/1/members/2", { channel_id: 10.5 })).toBe("10.5");
  // Nor anything else, which JSON may send as any id: a bigint once code gives bigints a toJSON, an object with its own.
  expect(req("/channels/30", { parent_id: 12n })).toBe("(bigint)");
  expect(req("/channels/30", { parent_id: { toJSON: () => "12" } })).toBe("(object)");
  expect(req("/guilds/1/members/2", { channel_id: true })).toBe("(boolean)");
  expect([new ChannelBlockedError("10").message, new ChannelBlockedError("012").message]).toEqual([
    "Channel 10 is blocked: Herald stays out of it.",
    `Channel id "012" isn't written as Discord writes ids, so Herald can't tell it isn't a blocked channel: give it plainly.`,
  ]);
});

test("a message forwarded from a blocked channel is refused, as discord.js sends it, for everyone; a reply names no channel", async () => {
  class ForwardRest extends REST {}
  const sent: unknown[] = [];
  const makeRequest = async (_url: string, init: { body?: string }) => {
    sent.push(JSON.parse(init.body ?? "{}").message_reference);
    const message = { id: "40", channel_id: "30", type: 0, content: "", author: { id: "9", username: "h", discriminator: "0" } };
    return new Response(JSON.stringify({ ...message, timestamp: "2026-01-01T00:00:00Z", attachments: [], embeds: [], mentions: [] }), {
      headers: { "content-type": "application/json" },
    });
  };
  const client = new Client({ intents: [] });
  client.rest = new ForwardRest({ makeRequest: makeRequest as never, retries: 0 }).setToken("x");
  installRestGuard(client.rest, { isBlockedChannel: isBlocked });
  const dm = new (DMChannel as unknown as new (client: Client, data: object) => DMChannel)(client, {
    id: "30",
    type: ChannelType.DM,
    recipients: [{ id: "2", username: "z", discriminator: "0" }],
  });
  await dm.send({ content: "hear ye", reply: { messageReference: "20" } });
  await expect(acting.run(MONARCH, () => dm.send({ forward: { message: "20", channel: "10" } }))).rejects.toBeInstanceOf(
    ChannelBlockedError,
  );
  await expect(dm.send({ forward: { message: "21", channel: "21" } })).rejects.toBeInstanceOf(ChannelBlockedError); // a blocked category's thread
  await dm.send({ forward: { message: "20", channel: "31" } });
  expect(sent).toEqual([
    { message_id: "20", fail_if_not_exists: true },
    { type: 1, message_id: "20", channel_id: "31" },
  ]);
  expect(blockedChannelIn({ fullRoute: "/channels/30/messages", body: { message_reference: { channel_id: 10n } } }, isBlocked)).toBe(
    "(bigint)",
  );
  await disconnect(client);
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
  expect(post("77", "020")).toBe("020"); // ...led by a zero
  expect(post("88")).toBeNull(); // not Herald's: its channel isn't known
});

test("the REST guard keeps everyone, the monarch included, out of blocked channels", async () => {
  class BlockingRest {
    calls: string[] = [];
    async queueRequest(req: { method: string; fullRoute: string; body?: unknown; passThroughBody?: boolean }) {
      this.calls.push(`${req.method} ${req.fullRoute}`);
      return "ok";
    }
  }
  const rest = new BlockingRest();
  installRestGuard(rest, { isBlockedChannel: isBlocked });
  const post = (channel: string) => ({ method: "POST", fullRoute: `/channels/${channel}/messages` });
  await expect(rest.queueRequest(post("10"))).rejects.toBeInstanceOf(ChannelBlockedError);
  await expect(acting.run(MONARCH, () => rest.queueRequest(post("21")))).rejects.toBeInstanceOf(ChannelBlockedError);
  // The server's own channels pointed at a blocked one, or at one led by a zero.
  for (const body of [{ system_channel_id: "10" }, { afk_channel_id: "12" }, { rules_channel_id: "010" }]) {
    const edit = { method: "PATCH", fullRoute: "/guilds/1", body };
    await expect(acting.run(MONARCH, () => rest.queueRequest(edit))).rejects.toBeInstanceOf(ChannelBlockedError);
  }
  await expect(acting.run(COURTIER, () => rest.queueRequest({ method: "GET", fullRoute: "/channels/10/messages" }))).rejects.toBeInstanceOf(
    ChannelBlockedError,
  );
  // A body sent as given (passThroughBody) is read by no guard, so it isn't sent at all, by anyone.
  const forward = JSON.stringify({ message_reference: { type: 1, message_id: "5", channel_id: "10" } });
  const unread = acting.run(MONARCH, () => rest.queueRequest({ ...post("30"), body: forward, passThroughBody: true }));
  await expect(unread).rejects.toThrow(`Herald refuses the Discord route "/channels/30/messages": its body would be sent as given`);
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
  expect([Reflect.deleteProperty(client, "emit"), Reflect.set(client, "emit", () => true)]).toEqual([false, false]); // nor taken off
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
  await disconnect(client);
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
  await disconnect(client);
});

test("Herald's own listeners are kept: removing all of an emitter's leaves them, removing one by reference throws, and only Herald releases them", () => {
  const e = new EventEmitter();
  const calls: string[] = [];
  const router = listenAsHerald(e, "x", () => calls.push("router"));
  const other = listenAsHerald(e, "y", () => calls.push("other"));
  acting.run(COURTIER, () => {
    e.on("x", () => calls.push("code's"));
    e.once("x", () => calls.push("code's once"));
    e.on("z", () => calls.push("code's z"));
  });
  e.removeAllListeners("x");
  e.emit("x");
  expect(calls).toEqual(["router"]);
  acting.run(COURTIER, () => e.on("x", () => calls.push("code's again")));
  e.removeAllListeners(); // every event
  calls.length = 0;
  for (const event of ["x", "y", "z"]) e.emit(event);
  expect(calls).toEqual(["router", "other"]);
  expect(() => e.off("x", e.listeners("x")[0] as () => void)).toThrow(KeptListenerError);
  expect(() => acting.run(COURTIER, () => e.removeListener("y", other))).toThrow(
    "That y listener is Herald's own: code may not remove it.",
  );
  releaseListener(e, "x", router);
  releaseListener(e, "y", other);
  expect(e.eventNames()).toEqual([]);
  // An emitter with none of Herald's is left to the original: everything goes.
  const plain = new EventEmitter();
  plain.on("x", () => {});
  plain.removeAllListeners();
  expect(plain.eventNames()).toEqual([]);
});

test("a code's listener that throws stops none of the event's others, appended or prepended: it's logged once, inertly, under its work's scope", () => {
  const e = new EventEmitter();
  const heard: string[] = [];
  const lines: { level: string; scope: string | null; text: string }[] = [];
  const off = bus.on("log", (line) => void lines.push({ level: line.level, scope: line.scope, text: line.text }));
  const touched: string[] = [];
  const hostile = new Proxy(
    {},
    {
      get: (_target, key) => {
        touched.push(String(key));
        return () => "ran";
      },
    },
  );
  try {
    listenAsHerald(e, "messageCreate", () => heard.push("Herald's router"));
    workScope.run("cmd 12", () =>
      acting.run(COURTIER, () => {
        e.prependListener("messageCreate", (m: { nope: { x: unknown } }) => m.nope.x); // before Herald's
        e.on("messageCreate", () => {
          throw hostile;
        });
      }),
    );
    listenAsHerald(e, "messageCreate", () => heard.push("a task started later"));
    expect(() => e.emit("messageCreate", {})).not.toThrow();
  } finally {
    off();
  }
  expect(heard).toEqual(["Herald's router", "a task started later"]);
  const threw = lines.filter((l) => l.text.includes("listener threw"));
  expect(threw.map((l) => [l.level, l.scope])).toEqual([
    ["error", "cmd 12"],
    ["error", "cmd 12"],
  ]);
  expect(threw[0]!.text).toStartWith(`A "messageCreate" listener threw (the event's other listeners still heard it): TypeError:`);
  expect(threw[1]!.text).toBe(`A "messageCreate" listener threw (the event's other listeners still heard it): [a Proxy]`);
  expect(touched).toEqual([]); // nothing of the thrown value ran
});

test("a collector's collect handler of the code's that throws is logged, and the collector's other handlers still collect", async () => {
  const client = new Client({ intents: [] });
  const seen: string[] = [];
  const lines: string[] = [];
  const off = bus.on("log", (line) => void (line.text.includes("listener threw") && lines.push(`${line.scope}: ${line.text}`)));
  const collector = workScope.run("cmd 13", () =>
    acting.run(COURTIER, () => {
      const c = new MessageCollector({ client, id: "chan" } as never);
      c.on("collect", () => {
        throw new Error("a bug in the code");
      });
      c.on("collect", () => seen.push(acting.getStore()?.role ?? "nobody"));
      return c;
    }),
  );
  gatewayEmit(client, "messageCreate", { id: "m1", channelId: "chan" });
  await Bun.sleep(5);
  off();
  collector.stop();
  expect(seen).toEqual(["courtier"]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toStartWith(
    `cmd 13: A "collect" listener threw (the event's other listeners still heard it): Error: a bug in the code\n`,
  );
  await disconnect(client);
});

test("a code's listener that throws on every event is logged for its first three throws, then once to say the rest aren't", () => {
  const e = new EventEmitter();
  const lines: { scope: string | null; text: string }[] = [];
  const off = bus.on("log", (line) => void (line.text.includes("listener threw") && lines.push({ scope: line.scope, text: line.text })));
  let heard = 0;
  try {
    workScope.run("task tbusy", () =>
      acting.run(COURTIER, () =>
        e.on("messageCreate", () => {
          throw "a bug";
        }),
      ),
    );
    listenAsHerald(e, "messageCreate", () => heard++);
    for (let i = 0; i < 10; i++) e.emit("messageCreate", {});
  } finally {
    off();
  }
  const threw = `A "messageCreate" listener threw (the event's other listeners still heard it)`;
  expect(lines).toEqual([
    { scope: "task tbusy", text: `${threw}: a bug` },
    { scope: "task tbusy", text: `${threw}: a bug` },
    { scope: "task tbusy", text: `${threw}: a bug` },
    { scope: "task tbusy", text: `${threw} 3 times: further throws of it aren't logged.` },
  ]);
  expect(heard).toBe(10); // the others heard every one
});
