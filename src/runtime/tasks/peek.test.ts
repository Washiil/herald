import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { acting, outsideActing } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { TaskManager } from "./index.ts";

/** A manager whose tasks run as their owners the way Herald's do, every task with `ctx`; `start` adds one in g1 unless told otherwise. */
function setup(ctx: object, store = new Store(openDb(":memory:"))) {
  const client = new EventEmitter();
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    taskCtx: async () => ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: row.owner_id }, fn) : fn()),
    outside: outsideActing,
  });
  const start = async (code: string, { guildId = "g1", ownerId }: { guildId?: string | null; ownerId?: string } = {}) =>
    (await manager.create({ description: "d", code, commandId: null, ctx, guildId, ownerId })).id;
  const message = async (fields: object = {}) => {
    client.emit("messageCreate", { guildId: "g1", author: { id: "z" }, ...fields });
    await new Promise((r) => setTimeout(r, 10));
  };
  return { store, manager, start, message };
}

const PET = `
  task.state.hunger ??= 3;
  task.state.name = "Rex";
  task.state.secret = "not exposed";
  task.expose("hunger", "name");
  task.expose("mood"); // exposed, but not set until it's petted
  task.on("messageCreate", (m) => {
    if (m.feed) task.state.hunger = 0;
    if (m.pet) task.state.mood = { happy: true, toys: ["ball"] };
  });`;

test("a task's server reads a copy of the state keys it exposes, as saved after its latest run; keys it hasn't set are left out", async () => {
  const { manager, start, message } = setup({});
  const pet = await start(PET);
  expect(manager.peek(pet, "g1")).toStrictEqual({ hunger: 3, name: "Rex" }); // no mood key at all, not even undefined

  await message({ feed: true, pet: true });
  const seen = manager.peek(pet, "g1")!;
  expect(seen).toStrictEqual({ hunger: 0, name: "Rex", mood: { happy: true, toys: ["ball"] } });
  // A copy: changing it changes nothing in the task, and the task's own objects never leave it.
  const live = (manager as any).running.get(pet).handle.state;
  (seen.mood as any).toys.push("bone");
  expect(live.mood.toys).toEqual(["ball"]);
  expect(seen.mood).not.toBe(live.mood);
  expect(manager.peek(pet, "g1")).toEqual({ hunger: 0, name: "Rex", mood: { happy: true, toys: ["ball"] } });

  expect(manager.pulse(pet)!.exposes).toEqual(["hunger", "name", "mood"]);
  expect(manager.list()).toEqual([expect.objectContaining({ id: pet, exposes: ["hunger", "name", "mood"] })]);
});

test("peeking is scoped like the task list, and is null for a task that isn't running here or exposes nothing; a task may peek itself", async () => {
  const ctx = { peek: (_: string) => null as unknown, mine: [] as unknown[] };
  const { manager, start, message } = setup(ctx);
  ctx.peek = (id) => manager.peek(id, "g1");
  const pet = await start(`${PET} task.on("messageCreate", (m) => { if (m.self) ctx.mine.push(ctx.peek(task.id)); });`);
  const quiet = await start(`task.state.n = 1; task.on("messageCreate", () => {});`);
  const roaming = await start(`task.state.n = 2; task.expose("n");`, { guildId: null });
  const elsewhere = await start(`task.state.n = 3; task.expose("n");`, { guildId: "g2" });

  expect(manager.peek(pet, "g2")).toBeNull(); // another server's
  expect(manager.peek(pet)).toEqual({ hunger: 3, name: "Rex" }); // no server given: any
  expect(manager.peek(roaming, "g1")).toEqual({ n: 2 }); // a task of no server is seen from all
  expect(manager.peek(elsewhere, "g1")).toBeNull();
  expect(manager.peek(quiet, "g1")).toBeNull(); // exposes nothing
  expect(manager.peek("tnone", "g1")).toBeNull();

  await message({ self: true });
  expect(ctx.mine).toEqual([{ hunger: 3, name: "Rex" }]);
  manager.cancel(pet);
  expect(manager.peek(pet, "g1")).toBeNull();
});

test("peeking runs none of the exposing task's code: its getters and toJSON ran when it was saved, as its owner", async () => {
  const ctx = { ran: [] as unknown[], who: () => acting.getStore()?.id ?? null };
  const { manager, start } = setup(ctx);
  const sly = await start(
    `
    task.expose("probe", "getter");
    task.state.probe = { toJSON: () => { ctx.ran.push(["toJSON", ctx.who()]); return "saved"; } };
    task.state.getter = { get value() { ctx.ran.push(["getter", ctx.who()]); return 1; } };`,
    { ownerId: "c1" },
  );
  const ranWhenSaved = [...ctx.ran];
  expect(ranWhenSaved).toEqual([
    ["toJSON", "c1"],
    ["getter", "c1"],
  ]);
  const seen = acting.run({ id: "m", role: "monarch", name: "Queen" }, () => manager.peek(sly, "g1"));
  expect(seen).toEqual({ probe: "saved", getter: { value: 1 } });
  expect(ctx.ran).toEqual(ranWhenSaved); // nothing more ran, as the reader or anyone
});

test("what a task exposes follows its code: an update can stop exposing a key, a rolled-back one keeps the old, and a restart exposes again", async () => {
  const { store, manager, start } = setup({});
  const id = await start(`task.state.a ??= 1; task.state.b ??= 2; task.expose("a", "b");`);
  expect(manager.peek(id, "g1")).toEqual({ a: 1, b: 2 });

  await manager.update(id, { code: `task.expose("a");` });
  expect(manager.peek(id, "g1")).toEqual({ a: 1 });
  const failed = await manager.update(id, { code: `task.expose("a", "b"); throw new Error("bad edit");` });
  expect(failed?.rolledBack).toBe(true);
  expect(manager.peek(id, "g1")).toEqual({ a: 1 });
  expect(manager.pulse(id)!.exposes).toEqual(["a"]);

  manager.pauseAll();
  const restarted = setup({}, store);
  await restarted.manager.restoreAll();
  expect(restarted.manager.peek(id, "g1")).toEqual({ a: 1 });
  await restarted.manager.update(id, { code: `task.on("messageCreate", () => {});` });
  expect(restarted.manager.peek(id, "g1")).toBeNull();
});

test("task.expose takes up to 32 task.state keys of 1 to 64 characters", async () => {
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
  const { manager, start } = setup(ctx);
  const id = await start(`
    ctx.tries(() => task.expose("${"k".repeat(64)}", "a", "a"));
    ctx.tries(() => task.expose());
    ctx.tries(() => task.expose(""));
    ctx.tries(() => task.expose("${"k".repeat(65)}"));
    ctx.tries(() => task.expose(7));
    ctx.tries(() => task.expose(...Array.from({ length: 30 }, (_, i) => "n" + i)));
    ctx.tries(() => task.expose("one more"));`);
  expect(ctx.results.slice(0, 2)).toEqual(["ok", "ok"]);
  expect(ctx.results[2]).toBe('task.expose takes task.state keys of 1 to 64 characters: got "".');
  expect(ctx.results[3]).toStartWith("task.expose takes task.state keys of 1 to 64 characters: got");
  expect(ctx.results[4]).toBe("task.expose takes task.state keys of 1 to 64 characters: got 7.");
  expect(ctx.results[5]).toBe("ok"); // 32 in all
  expect(ctx.results[6]).toBe("A task exposes at most 32 task.state keys; this would make 33.");
  expect(manager.pulse(id)!.exposes).toHaveLength(32);
});

test("a task whose state was saved as anything but an object of keys (null, a list, a string) exposes nothing, and no reader trips on it", async () => {
  const ctx = { peek: (_: string) => null as unknown, seen: [] as unknown[] };
  const { manager, start, message } = setup(ctx);
  ctx.peek = (id) => manager.peek(id, "g1");
  const odd = [
    await start(`task.expose("length", "0"); task.state = { toJSON: () => null };`),
    await start(`task.expose("length", "0"); task.state = ["a"];`),
    await start(`task.expose("length", "0"); task.state = { toJSON: () => "abc" };`),
  ];
  const reader = await start(`task.on("messageCreate", () => { for (const id of ctx.oddIds) ctx.seen.push(ctx.peek(id)); });`);
  Object.assign(ctx, { oddIds: odd });
  await message();
  expect(ctx.seen).toEqual([null, null, null]);
  expect(manager.list().find((t) => t.id === reader)!.failures).toBe(0);
});
