import { expect, test } from "bun:test";
import * as discord from "discord.js";
import { EventEmitter } from "node:events";
import { openDb, Store } from "./db/index.ts";
import { involvesBot, TaskManager } from "./tasks.ts";

function setup(dbStore = new Store(openDb(":memory:"))) {
  const client = new EventEmitter();
  const failures: string[] = [];
  const manager = new TaskManager({
    client,
    store: dbStore,
    botId: () => "bot",
    restoreCtx: async () => ({ restored: true }),
    onFailure: (_row, err) => failures.push(err),
  });
  return { client, store: dbStore, manager, failures };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

const COUNTDOWN = `
  task.state.left ??= 3;
  task.on("messageCreate", (m) => {
    if (m.author.id !== "z") return;
    ctx.deleted.push(m.id);
    if (--task.state.left <= 0) task.done();
  });
`;

test("listeners fire, state persists, done() removes listeners", async () => {
  const { client, store, manager } = setup();
  const ctx = { deleted: [] as string[] };
  const { id, result } = await manager.create({ description: "countdown", code: COUNTDOWN, commandId: null, ctx });
  expect(result.ok).toBe(true);
  expect(client.listenerCount("messageCreate")).toBe(1);

  client.emit("messageCreate", { id: "1", author: { id: "z" } });
  client.emit("messageCreate", { id: "x", author: { id: "someone" } });
  client.emit("messageCreate", { id: "b", author: { id: "bot" } }); // bot's own message is ignored
  await tick();
  expect(ctx.deleted).toEqual(["1"]);
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ left: 2 });

  client.emit("messageCreate", { id: "2", author: { id: "z" } });
  client.emit("messageCreate", { id: "3", author: { id: "z" } });
  await tick();
  client.emit("messageCreate", { id: "4", author: { id: "z" } });
  await tick();
  expect(ctx.deleted).toEqual(["1", "2", "3"]);
  expect(store.getTask(id)!.status).toBe("done");
  expect(client.listenerCount("messageCreate")).toBe(0);
  expect(manager.list()).toEqual([]);
});

test("restoring after a restart continues from saved state", async () => {
  const first = setup();
  const ctx1 = { deleted: [] as string[] };
  const { id } = await first.manager.create({ description: "countdown", code: COUNTDOWN, commandId: null, ctx: ctx1 });
  first.client.emit("messageCreate", { id: "1", author: { id: "z" } });
  await tick();

  // "Restart": a new manager and client over the same database.
  const ctx2 = { deleted: [] as string[] };
  const second = setup(first.store);
  (second.manager as any).deps.restoreCtx = async () => ctx2;
  const { restored, failed } = await second.manager.restoreAll();
  expect(restored).toBe(1);
  expect(failed).toEqual([]);
  for (const n of ["2", "3", "4"]) second.client.emit("messageCreate", { id: n, author: { id: "z" } });
  await tick();
  expect(ctx2.deleted).toEqual(["2", "3"]);
  expect(second.store.getTask(id)!.status).toBe("done");
});

test("setup errors mark the task as errored and clean up", async () => {
  const { client, store, manager } = setup();
  const { id, result } = await manager.create({
    description: "broken",
    code: `task.on("messageCreate", () => {}); throw new Error("bad setup");`,
    commandId: null,
    ctx: {},
  });
  expect(result.ok).toBe(false);
  expect(store.getTask(id)!.status).toBe("error");
  expect(store.getTask(id)!.last_error).toContain("bad setup");
  expect(client.listenerCount("messageCreate")).toBe(0);
});

test("repeated handler failures shut the task off", async () => {
  const { client, store, manager, failures } = setup();
  const { id } = await manager.create({
    description: "flaky",
    code: `task.on("messageCreate", () => { throw new Error("boom"); });`,
    commandId: null,
    ctx: {},
  });
  for (let i = 0; i < 5; i++) client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  expect(store.getTask(id)!.status).toBe("error");
  expect(failures).toHaveLength(1);
  expect(client.listenerCount("messageCreate")).toBe(0);
});

test("cancel clears listeners and timers; past-due at() fires immediately", async () => {
  const { client, store, manager } = setup();
  const ctx = { fired: 0 };
  const { id } = await manager.create({
    description: "timers",
    code: `
      task.on("messageCreate", () => {});
      task.every(60_000, () => {});
      task.at(Date.now() - 1000, () => { ctx.fired++; });
      task.at(Date.now() + 60_000, () => { ctx.fired += 100; });
    `,
    commandId: null,
    ctx,
  });
  await tick();
  expect(ctx.fired).toBe(1);
  expect(manager.cancel(id)).toBe(true);
  expect(store.getTask(id)!.status).toBe("cancelled");
  expect(client.listenerCount("messageCreate")).toBe(0);
  expect(manager.cancel(id)).toBe(false);
});

test("dormant tasks (not restored, e.g. safe mode) can be listed and cancelled", async () => {
  const first = setup();
  const { id } = await first.manager.create({ description: "bell", code: `task.on("messageCreate", () => {})`, commandId: null, ctx: {} });
  const second = setup(first.store); // restarted without restoreAll()
  expect(second.manager.dormant()).toEqual([{ id, description: "bell" }]);
  expect(second.manager.cancel(id)).toBe(true);
  expect(second.store.activeTasks()).toHaveLength(0);
});

test("a courtier's task runs its setup and handlers as that courtier", async () => {
  const { acting } = await import("./court/index.ts");
  const client = new EventEmitter();
  const store = new Store(openDb(":memory:"));
  const seen: (string | undefined)[] = [];
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    restoreCtx: async () => ({}),
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: "c" }, fn) : fn()),
  });
  const ctx = { seen, who: () => acting.getStore()?.id };
  await manager.create({
    description: "who am i",
    code: `ctx.seen.push(ctx.who()); task.on("messageCreate", () => { ctx.seen.push(ctx.who()); });`,
    commandId: null,
    ctx,
    ownerId: "c1",
  });
  await manager.create({ description: "monarch's", code: `task.on("messageCreate", () => { ctx.seen.push(ctx.who()); });`, commandId: null, ctx });
  client.emit("messageCreate", { author: { id: "someone" } });
  await tick();
  expect(seen).toEqual(["c1", "c1", undefined]);
  expect(manager.ownerOf(manager.list()[0]!.id)).toBe("c1");
  expect(manager.cancelOwnedBy("c1")).toBe(1);
  expect(manager.list()).toHaveLength(1);
});

/** A discord.js object of class `cls` without running its (private) constructor. */
function fake(cls: { prototype: object }, fields: Record<string, unknown>): object {
  return Object.assign(Object.create(cls.prototype), fields);
}

test("events about the bot's own voice state or presence are recognized as its own", () => {
  expect(involvesBot([null, fake(discord.VoiceState, { id: "bot" })], "bot")).toBe(true);
  expect(involvesBot([fake(discord.Presence, { userId: "bot" })], "bot")).toBe(true);
  expect(involvesBot([fake(discord.User, { id: "bot" })], "bot")).toBe(true);
  expect(involvesBot([{ author: { id: "bot" } }], "bot")).toBe(true);

  expect(involvesBot([fake(discord.VoiceState, { id: "z" }), fake(discord.VoiceState, { id: "z" })], "bot")).toBe(false);
  expect(involvesBot([fake(discord.Presence, { userId: "z" })], "bot")).toBe(false);
  expect(involvesBot([{ id: "bot" }], "bot")).toBe(false); // a plain object with an id isn't a user
  expect(involvesBot([fake(discord.VoiceState, { id: "bot" })], undefined)).toBe(false);
});
