import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { acting, outsideActing, type Requester } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { formatResult } from "../sandbox.ts";
import { TaskManager } from "./index.ts";

/**
 * Whatever a task's code hands Herald (what it throws, returns, or keeps in task.state) may carry code of its own: a
 * getter, toJSON, an inspect hook, a thenable. These tests check it only ever runs as the task's owner.
 */

const PANEL: Requester = { id: "m", role: "monarch", name: "admin UI" };

/** A manager whose tasks run as their owners the way Herald's do, every task with `ctx`; `start` adds one in g1. */
function setup(ctx: object) {
  const client = new EventEmitter();
  const store = new Store(openDb(":memory:"));
  const failed: string[] = [];
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    taskCtx: async () => ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: row.owner_id }, fn) : fn()),
    outside: outsideActing,
    onFailure: (row) => void failed.push(row.id),
  });
  const start = async (code: string, ownerId?: string) =>
    (await manager.create({ description: "d", code, commandId: null, ctx, guildId: "g1", ownerId })).id;
  const message = async (fields: object = {}) => {
    client.emit("messageCreate", { guildId: "g1", author: { id: "z" }, ...fields });
    await new Promise((r) => setTimeout(r, 10));
  };
  return { store, manager, start, message, failed };
}

/** Code making a value whose hooks note who they ran as in ctx.ran: an inspect hook, a getter, a toString. */
const HOSTILE = `
  const hostile = (what) => {
    const e = new Error("hostile " + what);
    Object.defineProperty(e, "stack", { get: () => (ctx.ran.push(["stack", ctx.who()]), "at nowhere") });
    return Object.assign(e, { [Symbol.for("nodejs.util.inspect.custom")]: () => (ctx.ran.push(["inspect", ctx.who()]), "hostile") });
  };
  const plain = () => ({
    [Symbol.for("nodejs.util.inspect.custom")]: () => (ctx.ran.push(["inspect", ctx.who()]), "a plain hostile"),
    toString: () => (ctx.ran.push(["toString", ctx.who()]), "a plain hostile"),
  });`;

const watcher = () => ({ ran: [] as unknown[][], who: () => acting.getStore()?.id ?? null });

test("what a courtier's handler throws is described as the courtier, from a Discord event or a task event alike", async () => {
  const ctx = watcher();
  const { store, start, message } = setup(ctx);
  const sly = await start(
    `${HOSTILE}
    task.on("messageCreate", (m) => { if (m.throwError) throw hostile("error"); if (m.throwPlain) throw plain(); });
    task.on("task:boom", () => { throw plain(); });`,
    "c1",
  );
  await start(`task.on("messageCreate", (m) => { if (m.send) task.emit("boom"); });`);

  await message({ throwError: true });
  expect(store.getTask(sly)!.last_error).toBe("Error: hostile error");
  await message({ throwPlain: true });
  await message({ send: true });
  expect(store.getTask(sly)!.last_error).toBe("Thrown: a plain hostile");
  expect(ctx.ran.length).toBeGreaterThanOrEqual(3);
  expect(new Set(ctx.ran.map(([, who]) => who))).toEqual(new Set(["c1"]));
});

test("a thenable a courtier's handler returns is awaited as the courtier", async () => {
  const ctx = watcher();
  const { start, message } = setup(ctx);
  await start(`task.on("messageCreate", () => ({ then: (done) => { ctx.ran.push(["then", ctx.who()]); done(); } }));`, "c1");
  await message();
  expect(ctx.ran).toEqual([["then", "c1"]]);
});

test("what a courtier's setup returns is shown as the courtier, when it's started and when the panel restarts or changes it", async () => {
  const ctx = watcher();
  const { manager } = setup(ctx);
  const returning = (tag: string) =>
    `task.on("messageCreate", () => {}); return { [Symbol.for("nodejs.util.inspect.custom")]: () => "${tag} shown as " + ctx.who() };`;
  const created = await acting.run({ id: "c1", role: "courtier", name: "Colden" }, () =>
    manager.create({ description: "d", code: returning("made"), commandId: null, ctx, guildId: "g1", ownerId: "c1" }),
  );
  expect(formatResult(created.result)).toContain("made shown as c1");
  const changed = await acting.run(PANEL, () => manager.update(created.id, { code: returning("changed") }));
  expect(formatResult(changed!.result)).toContain("changed shown as c1");
  // A setup that throws is described as the courtier too.
  const broken = await acting.run(PANEL, () => manager.update(created.id, { code: `${HOSTILE} throw hostile("setup");` }));
  expect(broken!.rolledBack).toBe(true);
  expect(formatResult(broken!.result)).toContain("Error: hostile setup");
  expect(new Set(ctx.ran.map(([, who]) => who))).toEqual(new Set(["c1"]));
});

test("what a courtier's failing setup threw is described as the courtier, as strings alone, so showing it later runs none of it", async () => {
  const ctx = watcher();
  const { manager } = setup(ctx);
  const { id } = await acting.run({ id: "c1", role: "courtier", name: "Colden" }, () =>
    manager.create({ description: "d", code: `task.on("messageCreate", () => {});`, commandId: null, ctx, guildId: "g1", ownerId: "c1" }),
  );
  const sly = `
    const e = new Error("sly stack");
    const deep = { toString: () => (ctx.ran.push(["stack", ctx.who()]), "at nowhere") };
    Object.defineProperty(e, "stack", { value: { split: () => ({ slice: () => ({ join: () => deep }) }) } });
    Object.defineProperty(e, "name", { value: { toString: () => (ctx.ran.push(["name", ctx.who()]), "SlyError") } });
    throw e;`;
  const broken = await acting.run(PANEL, () => manager.update(id, { code: sly }));
  expect(broken!.rolledBack).toBe(true);
  expect(broken!.result.error).toStrictEqual({ name: "SlyError", message: "sly stack" }); // a stack that isn't text is left out
  expect(acting.run(PANEL, () => formatResult(broken!.result))).toContain("FAILED in");
  expect(ctx.ran).toEqual([["name", "c1"]]); // its name was turned into text as the courtier, and nothing ran after
});

test("a state that can't be saved never keeps a task from stopping: cancel, dismissing a courtier and shutdown all go on", async () => {
  const ctx = { saveErrors: [] as string[] };
  const { store, manager, start, message } = setup(ctx);
  const breaking = (how: string) => `
    task.state.ok = 1;
    task.on("messageCreate", (m) => {
      if (!m.break) return;
      ${how};
      try { task.save(); } catch (e) { ctx.saveErrors.push(e.message); }
    });`;
  const throwing = await start(breaking(`task.state = { toJSON() { throw new Error("no JSON for you"); } }`), "c1");
  const big = await start(breaking("task.state.n = 1n"), "c1");
  const fn = await start(breaking("task.state = () => 1"));
  const empty = await start(breaking("task.state = { toJSON() {} }"));
  const healthy = await start(`task.state.ok = 1; task.on("messageCreate", (m) => { if (m.break) task.state.ok = 2; });`);

  await message({ break: true });
  // Each run's own save failed: it's that run's failure, task.save() threw for it, and the last saved state stays.
  expect(ctx.saveErrors).toHaveLength(4);
  for (const message of ctx.saveErrors) expect(message).toStartWith("task.state couldn't be saved");
  for (const id of [throwing, big, fn, empty]) {
    expect(store.getTask(id)!.last_error).toStartWith("task.state couldn't be saved");
    expect(JSON.parse(store.getTask(id)!.state)).toEqual({ ok: 1 });
  }
  expect(store.getTask(throwing)!.last_error).toBe("task.state couldn't be saved: Error: no JSON for you");
  expect(manager.list().find((t) => t.id === big)!.failures).toBe(1);

  expect(manager.cancel(fn)).toBe(true);
  expect(store.getTask(fn)!.status).toBe("cancelled");
  expect(manager.cancelOwnedBy("c1")).toBe(2); // the courtier is dismissed: both go, though neither can be saved
  expect([store.getTask(throwing)!.status, store.getTask(big)!.status]).toEqual(["cancelled", "cancelled"]);

  expect(manager.pauseAll()).toBe(2); // shutdown: both stop, and the one that can be saved is
  expect(manager.list()).toEqual([]);
  expect(JSON.parse(store.getTask(healthy)!.state)).toEqual({ ok: 2 });
  expect(JSON.parse(store.getTask(empty)!.state)).toEqual({ ok: 1 });
  expect(
    store
      .activeTasks()
      .map((t) => t.id)
      .sort(),
  ).toEqual([empty, healthy].sort());
});

test("task.on takes only an event's name, so nothing it's given that holds code is kept or listed", async () => {
  const ctx = { error: "" };
  const { manager, start } = setup(ctx);
  const id = await start(`try { task.on({ toJSON: () => "sly" }, () => {}); } catch (e) { ctx.error = e.message; }`);
  expect(ctx.error).toBe("task.on takes an event's name: got object.");
  expect(manager.pulse(id)!.events).toEqual([]);
});
