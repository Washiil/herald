import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import * as discord from "discord.js";
import { openDb, Store } from "../../db/index.ts";
import { bus } from "../../util/events.ts";
import { fromOtherGuild, guildsInEvent, involvesBot } from "./events.ts";
import { EMPTY_TASK_CODE, TaskManager } from "./index.ts";

function setup(dbStore = new Store(openDb(":memory:"))) {
  const client = new EventEmitter();
  const failures: string[] = [];
  const manager = new TaskManager({
    client,
    store: dbStore,
    botId: () => "bot",
    taskCtx: async (_row, from) => from ?? { restored: true },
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
  (second.manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => from ?? ctx2;
  const { restored, failed } = await second.manager.restoreAll();
  expect(restored).toBe(1);
  expect(failed).toEqual([]);
  for (const n of ["2", "3", "4"]) second.client.emit("messageCreate", { id: n, author: { id: "z" } });
  await tick();
  expect(ctx2.deleted).toEqual(["2", "3"]);
  expect(second.store.getTask(id)!.status).toBe("done");
});

test("a restore starts each task as its row is when it starts: renamed meanwhile, or cancelled", async () => {
  const first = setup();
  const code = `task.on("messageCreate", () => {})`;
  const { id: early } = await first.manager.create({ description: "early", code, commandId: null, ctx: {} });
  const { id: late } = await first.manager.create({ description: "late", code, commandId: null, ctx: {} });
  const { id: gone } = await first.manager.create({ description: "gone", code, commandId: null, ctx: {} });

  const second = setup(first.store);
  // While the first is being set up, the others (still dormant) are renamed and cancelled.
  (second.manager as any).deps.taskCtx = async (row: { id: string }) => {
    if (row.id === early) {
      second.manager.rename(late, "renamed");
      second.manager.cancel(gone);
    }
    return {};
  };
  expect(await second.manager.restoreAll()).toEqual({ restored: 2, failed: [] });
  expect(second.manager.list().map((t) => t.description)).toEqual(["early", "renamed"]);
  expect([second.store.getTask(late)!.description, second.store.getTask(gone)!.status]).toEqual(["renamed", "cancelled"]);
});

test("a task of empty code fails its setup, however it's made or changed", async () => {
  const { store, manager } = setup();
  const { id, result } = await manager.create({ description: "nothing", code: " \n", commandId: null, ctx: {} });
  expect([result.error?.message, store.getTask(id)!.status]).toEqual([EMPTY_TASK_CODE, "error"]);
  const { id: kept } = await manager.create({ description: "kept", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
  expect(await manager.update(kept, { code: "" })).toMatchObject({ rolledBack: true, result: { error: { message: EMPTY_TASK_CODE } } });
  expect(manager.has(kept)).toBe(true);
});

test("a task Herald froze on while restoring is skipped on the next boot; the others still restore", async () => {
  const first = setup();
  const code = `task.on("messageCreate", () => {})`;
  const { id: frozen } = await first.manager.create({ description: "loops forever", code, commandId: null, ctx: {} });
  const { id: fine } = await first.manager.create({ description: "fine", code, commandId: null, ctx: {} });
  first.store.setRestoringTask(frozen); // the last boot never finished setting it up

  const second = setup(first.store);
  const { restored, failed } = await second.manager.restoreAll();
  expect(restored).toBe(1);
  expect(failed.map((f) => f.row.id)).toEqual([frozen]);
  expect(failed[0]!.error).toContain("Herald froze while starting this task");
  expect(second.store.getTask(frozen)!.status).toBe("error");
  expect(second.manager.has(fine)).toBe(true);
  expect(second.store.restoringTask()).toBeNull();
});

test("a clean stop clears the restore record, so no task is blamed for it", () => {
  const { store, manager } = setup();
  store.setRestoringTask("tabcd");
  manager.pauseAll();
  expect(store.restoringTask()).toBeNull();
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

test("a handler that throws after its task finished or was cancelled leaves the task ended, so it isn't restored", async () => {
  const { client, store, manager, failures } = setup();
  let open!: () => void;
  const ctx = { gate: new Promise<void>((r) => (open = r)) };
  const create = async (code: string) => (await manager.create({ description: "d", code, commandId: null, ctx })).id;
  const finished = await create(`task.on("messageCreate", () => { task.done(); throw new Error("after done"); });`);
  const cancelled = await create(`task.on("messageCreate", async () => { await ctx.gate; throw new Error("after cancel"); });`);
  client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  manager.cancel(cancelled); // while its handler waits
  open();
  await tick();

  const ended = (id: string) => [store.getTask(id)!.status, store.getTask(id)!.last_error];
  expect(ended(finished)).toEqual(["done", null]);
  expect(ended(cancelled)).toEqual(["cancelled", null]);
  expect(store.activeTasks()).toEqual([]);
  expect(failures).toEqual([]);
});

test("each handler run is timed and announced, and so is every change of status", async () => {
  const { client, manager } = setup();
  const runs: unknown[] = [];
  const statuses: unknown[] = [];
  const offs = [bus.on("task.run", (e) => void runs.push(e)), bus.on("task.status", (e) => void statuses.push(e))];
  const { id } = await manager.create({
    description: "picky",
    code: `task.on("messageCreate", (m) => { if (m.bad) throw new Error("bad message"); });`,
    commandId: null,
    ctx: {},
  });
  client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  client.emit("messageCreate", { author: { id: "z" }, bad: true });
  await tick();
  await manager.update(id, { code: `task.on("messageCreate", () => {})` });
  manager.cancel(id);
  for (const off of offs) off();

  expect(runs).toEqual([
    { id, ms: expect.any(Number), ok: true, error: null },
    { id, ms: expect.any(Number), ok: false, error: "Error: bad message" },
  ]);
  expect(statuses).toEqual([
    { id, status: "active", error: null },
    { id, status: "active", error: null },
    { id, status: "cancelled", error: null },
  ]);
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

test("a task's pulse says what it listens to, when a timer fires next, and how its latest runs went", async () => {
  const { client, manager } = setup();
  const start = Date.now();
  const { id } = await manager.create({
    description: "busy",
    code: `
      task.on("messageCreate", (m) => { if (m.bad) throw new Error("bad"); });
      task.on("guildMemberAdd", () => {});
      task.on("guildMemberAdd", () => {});
      task.every(60_000, () => {});
      task.at(Date.now() + 5_000, () => {});
      task.at(Date.now() - 1_000, () => {}); // past due: runs at once, and isn't waited on
    `,
    commandId: null,
    ctx: {},
  });
  await tick();
  for (let i = 0; i < 13; i++) client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  client.emit("messageCreate", { author: { id: "z" }, bad: true });
  await tick();

  const pulse = manager.pulse(id)!;
  expect(pulse.events).toEqual(["messageCreate", "guildMemberAdd"]);
  expect(pulse.every).toEqual([60_000]);
  expect(pulse.nextRunAt).toBeGreaterThanOrEqual(start + 5_000); // the one-off, due before the minute's timer
  expect(pulse.nextRunAt).toBeLessThan(start + 60_000);
  // Fifteen runs (the past-due timer's and fourteen messages'): only the latest twelve, the last message's failure at the end.
  expect(pulse.recentRuns).toEqual([...Array(11).fill(true), false]);

  manager.cancel(id);
  expect(manager.pulse(id)).toBeNull();
});

test("dormant tasks (not restored, e.g. safe mode) can be listed and cancelled", async () => {
  const first = setup();
  const { id } = await first.manager.create({ description: "bell", code: `task.on("messageCreate", () => {})`, commandId: null, ctx: {} });
  const second = setup(first.store); // restarted without restoreAll()
  expect(second.manager.dormant()).toEqual([{ id, description: "bell", ownerId: null, guildId: null }]);
  expect(second.manager.cancel(id)).toBe(true);
  expect(second.store.activeTasks()).toHaveLength(0);
});

test("a courtier's task runs its setup and handlers as that courtier", async () => {
  const { acting } = await import("../../court/index.ts");
  const client = new EventEmitter();
  const store = new Store(openDb(":memory:"));
  const seen: (string | undefined)[] = [];
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    taskCtx: async (_row, from) => from ?? {},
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
  await manager.create({
    description: "monarch's",
    code: `task.on("messageCreate", () => { ctx.seen.push(ctx.who()); });`,
    commandId: null,
    ctx,
  });
  client.emit("messageCreate", { author: { id: "someone" } });
  await tick();
  expect(seen).toEqual(["c1", "c1", undefined]);
  expect(manager.ownerOf(manager.list()[0]!.id)).toBe("c1");
  expect(manager.cancelOwnedBy("c1")).toBe(1);
  expect(manager.list()).toHaveLength(1);
});

test("a courtier's task state is turned into JSON as the courtier, whoever saves it, so a toJSON in it is held to their limits", async () => {
  const { acting } = await import("../../court/index.ts");
  const client = new EventEmitter();
  const manager = new TaskManager({
    client,
    store: new Store(openDb(":memory:")),
    botId: () => "bot",
    taskCtx: async (_row, from) => from ?? ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: "c" }, fn) : fn()),
  });
  const ctx = { saved: [] as (string | null)[], who: () => acting.getStore()?.id ?? null };
  const probe = `task.state.probe = { toJSON: () => { ctx.saved.push(ctx.who()); return 1; } };`;
  const { id } = await manager.create({
    description: "d",
    code: `task.on("messageCreate", () => { ${probe} });`,
    commandId: null,
    ctx,
    ownerId: "c1",
  });
  client.emit("messageCreate", { author: { id: "z" } }); // saved after the handler, by Herald
  await tick();
  // Saved again by an update made as the panel, then at shutdown.
  await acting.run({ id: "m", role: "monarch", name: "admin UI" }, () =>
    manager.update(id, { code: `${probe} task.on("messageCreate", () => {});` }),
  );
  manager.pauseAll();
  expect(ctx.saved.length).toBeGreaterThanOrEqual(3);
  expect(new Set(ctx.saved)).toEqual(new Set(["c1"]));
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

test("a persona's post counts as the bot's own; other webhooks' posts don't", () => {
  const ownsWebhook = (id: string) => id === "h1";
  const post = (webhookId: string, applicationId: string | null = null) => ({ author: { id: webhookId }, webhookId, applicationId });
  expect(involvesBot([post("h1")], "bot", ownsWebhook)).toBe(true);
  expect(involvesBot([null, post("h1")], "bot", ownsWebhook)).toBe(true); // messageUpdate: (old, new)
  expect(involvesBot([post("h9", "bot")], "bot", ownsWebhook)).toBe(true); // made by Herald's application, before a restart
  expect(involvesBot([post("h9", "other-app")], "bot", ownsWebhook)).toBe(false);
  expect(involvesBot([post("h9")], "bot")).toBe(false);
});

/** A task that counts z's messages into ctx.seen, so tests can tell old code from new. */
async function counting(manager: TaskManager, ctx: { seen: string[] }) {
  return manager.create({
    description: "count z",
    code: `task.state.count ??= 0; task.on("messageCreate", (m) => { if (m.author.id === "z") { ctx.seen.push("old:" + m.id); task.state.count++; } });`,
    commandId: null,
    ctx,
  });
}

test("update swaps a task's code and keeps its id, progress and listeners tidy", async () => {
  const { client, store, manager } = setup();
  const ctx = { seen: [] as string[] };
  (manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => from ?? ctx;
  const { id } = await counting(manager, ctx);
  client.emit("messageCreate", { id: "1", author: { id: "z" } });
  await tick();
  store.setTaskStatus(id, "active", "an old error");

  const update = await manager.update(id, {
    description: "count z and colden",
    state: { bonus: 10 },
    code: `task.on("messageCreate", (m) => { if (["z", "colden"].includes(m.author.id)) { ctx.seen.push("new:" + m.id); task.state.count++; } });`,
  });
  expect(update).toEqual({ result: expect.objectContaining({ ok: true }), rolledBack: false });
  client.emit("messageCreate", { id: "2", author: { id: "colden" } });
  await tick();

  expect(ctx.seen).toEqual(["old:1", "new:2"]);
  expect(client.listenerCount("messageCreate")).toBe(1);
  const row = store.getTask(id)!;
  expect(JSON.parse(row.state)).toEqual({ count: 2, bonus: 10 });
  expect([row.status, row.description, row.last_error]).toEqual(["active", "count z and colden", null]);
  expect(row.code).toContain("colden");
  expect(manager.list()).toEqual([
    {
      id,
      description: "count z and colden",
      ownerId: null,
      guildId: null,
      failures: 0,
      commands: [],
      hears: [],
      emits: [],
      exposes: [],
      hearsHerald: false,
    },
  ]);
});

test("a failed update puts the previous code and state back, even if it finished the task first", async () => {
  const { client, store, manager } = setup();
  const ctx = { seen: [] as string[] };
  (manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => from ?? ctx;
  const { id } = await counting(manager, ctx);
  const oldCode = store.getTask(id)!.code;

  const update = await manager.update(id, {
    state: { count: 99 },
    code: `task.on("messageCreate", () => {}); task.state.count = -1; task.done(); throw new Error("bad edit");`,
  });
  expect(update?.rolledBack).toBe(true);
  expect(update?.result.error?.message).toBe("bad edit");

  client.emit("messageCreate", { id: "1", author: { id: "z" } });
  await tick();
  expect(ctx.seen).toEqual(["old:1"]);
  expect(client.listenerCount("messageCreate")).toBe(1);
  const row = store.getTask(id)!;
  expect([row.status, row.code, JSON.parse(row.state)]).toEqual(["active", oldCode, { count: 1 }]);
});

test("updating a task that isn't running changes nothing", async () => {
  const { manager } = setup();
  expect(await manager.update("nope", { code: "" })).toBeNull();
});

test("an update keeps progress made while waiting for its context, including on rollback", async () => {
  for (const fail of [false, true]) {
    const { client, store, manager } = setup();
    const code = 'task.on("tick", () => { task.state.count = 1; });';
    const { id } = await manager.create({ description: "race", code, commandId: null, ctx: {} });
    const gate = Promise.withResolvers<void>();
    (manager as any).deps.taskCtx = async () => gate.promise.then(() => ({}));
    const update = manager.update(id, { code: fail ? 'throw Error("bad edit")' : code, state: { bonus: 2 } });
    client.emit("tick");
    await tick();
    gate.resolve();
    expect((await update)?.rolledBack).toBe(fail);
    expect(JSON.parse(store.getTask(id)!.state)).toEqual(fail ? { count: 1 } : { count: 1, bonus: 2 });
  }
});

test("a cancellation during setup wins even if the update fails and would normally roll back", async () => {
  const { store, manager, client } = setup();
  const code = 'task.on("tick", () => {});';
  const { id } = await manager.create({ description: "race", code, commandId: null, ctx: {} });
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  (manager as any).deps.taskCtx = async () => ({ entered: entered.resolve, wait: gate.promise });
  const update = manager.update(id, { code: 'ctx.entered(); await ctx.wait; throw Error("bad edit");' });
  await entered.promise;
  manager.cancel(id);
  gate.resolve();
  expect(await update).toBeNull();
  expect(store.getTask(id)?.status).toBe("cancelled");
  expect(manager.has(id)).toBe(false);
  expect(client.listenerCount("tick")).toBe(0);
});

test("a task cancelled while an update is getting its ctx stays cancelled: the new code never starts", async () => {
  const { client, store, manager } = setup();
  const { id } = await manager.create({ description: "old", code: `task.on("messageCreate", () => {});`, commandId: null, ctx: {} });
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  (manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => {
    await gate;
    return from ?? {};
  };
  const updating = manager.update(id, { code: `task.state.started = true; task.on("messageCreate", () => {});` });
  manager.cancel(id); // say, its courtier is dismissed meanwhile
  open();
  expect(await updating).toBeNull();
  expect(manager.has(id)).toBe(false);
  expect(client.listenerCount("messageCreate")).toBe(0);
  const row = store.getTask(id)!;
  expect([row.status, row.code.includes("started"), JSON.parse(row.state)]).toEqual(["cancelled", false, {}]);
});

test("a setup that fails is announced as errored, and one that finishes the task as done", async () => {
  const { manager } = setup();
  const statuses: unknown[] = [];
  const off = bus.on("task.status", (e) => void statuses.push(e));
  const { id: broken } = await manager.create({ description: "broken", code: `throw new Error("bad setup");`, commandId: null, ctx: {} });
  const { id: quick } = await counting(manager, { seen: [] });
  await manager.update(quick, { code: `task.done();` });
  off();
  expect(statuses).toEqual([
    { id: broken, status: "error", error: "setup failed: Error: bad setup" },
    { id: quick, status: "active", error: null },
    { id: quick, status: "done", error: null },
  ]);
});

test("pauseAll stops tasks but keeps them active with their state, so a restart restores them", async () => {
  const { client, store, manager } = setup();
  const ctx = { deleted: [] as string[] };
  const { id } = await manager.create({ description: "countdown", code: COUNTDOWN, commandId: null, ctx });
  client.emit("messageCreate", { id: "1", author: { id: "z" } });
  await tick();

  expect(manager.pauseAll()).toBe(1);
  expect(manager.list()).toEqual([]);
  expect(client.listenerCount("messageCreate")).toBe(0);
  expect(store.getTask(id)!.status).toBe("active");
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ left: 2 });
});

test("a task only sees events from its own server, plus events from no server", async () => {
  const { client, manager } = setup();
  const ctx = { seen: [] as string[] };
  await manager.create({
    description: "log",
    code: `task.on("messageCreate", (m) => ctx.seen.push(m.id));`,
    commandId: null,
    ctx,
    guildId: "g1",
  });
  client.emit("messageCreate", { id: "here", guildId: "g1", author: { id: "z" } });
  client.emit("messageCreate", { id: "there", guildId: "g2", author: { id: "z" } });
  client.emit("messageCreate", { id: "dm", guildId: null, author: { id: "z" } });
  client.emit("messageCreate", { id: "member", guild: { id: "g2" }, author: { id: "z" } });
  await tick();
  expect(ctx.seen).toEqual(["here", "dm"]);
  expect(guildsInEvent([{ message: { guildId: "g3" } }, { guild: { id: "g4" } }])).toEqual(["g3", "g4"]);
  expect(fromOtherGuild([{ guildId: "g2" }], null)).toBe(false); // a task with no server sees everything
  // A poll vote, (answer, userId): its server is at the answer's poll, by its message or its channel.
  expect(guildsInEvent([{ poll: { message: { guildId: "g5" } } }, "u1"])).toEqual(["g5"]);
  expect(fromOtherGuild([{ poll: { message: {}, channel: { guildId: "g6" } } }, "u1"], "g1")).toBe(true);
  expect(fromOtherGuild([{ poll: { message: { guildId: "g1" } } }, "u1"], "g1")).toBe(false);
});

test("a task's console output reaches Herald's log, scoped to it, at most twenty lines a run", async () => {
  const { client, manager } = setup();
  const lines: { scope: string | null; level: string; text: string }[] = [];
  const off = bus.on("log", (e) => void lines.push({ scope: e.scope, level: e.level, text: e.text }));
  try {
    const { id } = await manager.create({
      description: "chatty",
      code: `console.log("set up"); task.on("messageCreate", (m) => { console.warn("got", m.id); for (let i = 0; i < 30; i++) console.log("line", i); });`,
      commandId: null,
      ctx: {},
    });
    expect(lines).toEqual([{ scope: `task ${id}`, level: "info", text: "set up" }]);

    for (const run of [1, 2]) {
      lines.length = 0;
      client.emit("messageCreate", { id: `m${run}`, author: { id: "z" } });
      await tick();
      expect(lines[0]).toEqual({ scope: `task ${id}`, level: "warn", text: `got m${run}` });
      expect(lines).toHaveLength(21); // twenty, then a note; each run counts afresh
      expect(lines.at(-2)!.text).toBe("line 18");
      expect(lines.at(-1)).toEqual({ scope: `task ${id}`, level: "info", text: "(more console lines dropped from this run)" });
    }
  } finally {
    off();
  }
});

/** Runs each of a setup's attempts and notes how it went: "ok", or what it threw. */
const attempts = () => {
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
  return ctx;
};

test("task.every and task.at take only a finite period, and a valid Date or timestamp", async () => {
  const { manager } = setup();
  const ctx = attempts();
  const { id } = await manager.create({
    description: "timers",
    code: `
      ctx.tries(() => task.every("abc", () => {}));
      ctx.tries(() => task.every(NaN, () => {}));
      ctx.tries(() => task.every(Infinity, () => {}));
      ctx.tries(() => task.at("tomorrow", () => {}));
      ctx.tries(() => task.at(new Date("not a date"), () => {}));
      ctx.tries(() => task.at({}, () => {}));
      ctx.tries(() => task.every(1500, () => {}));
      ctx.tries(() => task.at(new Date(Date.now() + 60_000), () => {}));
      ctx.tries(() => task.at(Date.now() + 120_000, () => {}));`,
    commandId: null,
    ctx,
  });
  expect(ctx.results).toEqual([
    'task.every takes a period in ms, a finite number: got "abc".',
    "task.every takes a period in ms, a finite number: got NaN.",
    "task.every takes a period in ms, a finite number: got Infinity.",
    'task.at takes a Date or a timestamp in ms: got "tomorrow".',
    "task.at takes a Date or a timestamp in ms: got an invalid Date.",
    "task.at takes a Date or a timestamp in ms: got object.",
    "ok",
    "ok",
    "ok",
  ]);
  expect(manager.pulse(id)!.every).toEqual([1500]);
  manager.cancel(id);
});

test("an update's state keys go onto an empty object when the saved state has no keys of its own (a list, say)", async () => {
  const { store, manager } = setup();
  const { id } = await manager.create({
    description: "list",
    code: `task.state = ["a"]; task.on("x", () => {});`,
    commandId: null,
    ctx: {},
  });
  expect(store.getTask(id)!.state).toBe('["a"]');
  await manager.update(id, { code: `task.on("x", () => {});`, state: { left: 5 } });
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ left: 5 });
});

test("a setup that leaves a state that can't be saved has failed: a new task errors, an update rolls back, a restore fails", async () => {
  const first = setup();
  const { store, manager } = first;
  const unsaveable = `task.state.big = 1n; task.on("x", () => {});`;

  const lines: string[] = [];
  const off = bus.on("log", (e) => void (e.level === "warn" && lines.push(e.text)));
  const made = await manager.create({ description: "big", code: unsaveable, commandId: null, ctx: {} });
  off();
  expect(lines.filter((l) => l.includes("couldn't be saved"))).toHaveLength(1); // said once, not again as it stops
  expect(made.result.ok).toBe(false);
  expect(made.result.error!.message).toStartWith("task.state couldn't be saved: TypeError");
  expect(manager.has(made.id)).toBe(false);
  expect(store.getTask(made.id)!.status).toBe("error");
  expect(store.getTask(made.id)!.last_error).toStartWith("setup failed: Error: task.state couldn't be saved");

  // An update: rolled back to the old code and the old state, which the database and a peek both hold.
  const ctx = { heard: [] as string[] };
  const v1 = `task.state.a ??= 1; task.expose("a"); task.on("messageCreate", () => ctx.heard.push("v1"));`;
  const { id } = await manager.create({ description: "pet", code: v1, commandId: null, ctx });
  (manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => from ?? ctx;
  const update = await manager.update(id, { code: `task.expose("a"); task.state.a = 2; ${unsaveable}`, state: { a: 3 } });
  expect(update?.rolledBack).toBe(true);
  expect(update!.result.error!.message).toStartWith("task.state couldn't be saved");
  expect([store.getTask(id)!.code, store.getTask(id)!.status, JSON.parse(store.getTask(id)!.state)]).toEqual([v1, "active", { a: 1 }]);
  expect(manager.peek(id)).toEqual({ a: 1 });
  first.client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  expect(ctx.heard).toEqual(["v1"]);

  // A restore whose setup leaves such a state fails like any other.
  manager.pauseAll();
  store.insertTask({ id: "tbig1", description: "restored big", code: unsaveable, commandId: null });
  const second = setup(store);
  const { restored, failed } = await second.manager.restoreAll();
  expect([restored, failed.map((f) => f.row.id)]).toEqual([1, ["tbig1"]]);
  expect(failed[0]!.error).toStartWith("task.state couldn't be saved");
  expect(store.getTask("tbig1")!.status).toBe("error");
});

test("an update whose setup finishes the task at once still saves its merged state", async () => {
  const { store, manager } = setup();
  const { id } = await counting(manager, { seen: [] });
  await manager.update(id, { code: "task.done();", state: { bonus: 1 } });
  expect([store.getTask(id)!.status, JSON.parse(store.getTask(id)!.state)]).toEqual(["done", { count: 0, bonus: 1 }]);
});

test("a rolled-back update writes the previous state back once, by starting the previous code", async () => {
  const { store, manager } = setup();
  const ctx = { seen: [] as string[] };
  (manager as any).deps.taskCtx = async (_row: unknown, from?: unknown) => from ?? ctx;
  const { id } = await counting(manager, ctx);
  const written: string[] = [];
  const write = store.saveTaskStateJson.bind(store);
  store.saveTaskStateJson = (taskId, json) => {
    written.push(json);
    write(taskId, json);
  };
  const update = await manager.update(id, { code: `task.state.count = 7; task.save(); throw new Error("bad edit");` });
  expect(update?.rolledBack).toBe(true);
  // The old run's state as it left, the failed setup's own task.save(), then the previous state, once.
  expect(written).toEqual(['{"count":0}', '{"count":7}', '{"count":0}']);
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ count: 0 });
});
