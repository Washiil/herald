import { expect, jest, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  acting,
  beginChain,
  currentChain,
  firedByCode,
  fromDiscord,
  inChain,
  outsideActing,
  type Requester,
  START,
} from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { bus } from "../../util/events.ts";
import { workScope } from "../../util/log.ts";
import { droppedLine } from "./bus.ts";
import { MAX_HOPS } from "./chain.ts";
import { TaskManager, type TaskManagerDeps } from "./index.ts";
import type { TaskRun } from "./run.ts";

const courtier = (id: string): Requester => ({ id, role: "courtier", name: id });

/**
 * A manager whose tasks run as their owners the way Herald's do (a courtier's inside acting.run, the monarch's as they
 * are, every task event delivered outside whoever is acting), every task with `ctx`, and `start` to add one: in server
 * g1 unless told otherwise, the monarch's unless owned. `store` restarts over an earlier one's database; `onFailure`
 * hears a task switched off.
 */
function setup(
  ctx: object,
  { store = new Store(openDb(":memory:")), onFailure }: Pick<TaskManagerDeps<object>, "onFailure"> & { store?: Store } = {},
) {
  const client = new EventEmitter();
  const manager = new TaskManager({
    client,
    store,
    botId: () => "bot",
    taskCtx: async () => ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run(courtier(row.owner_id), fn) : fn()),
    outside: outsideActing,
    onFailure,
  });
  const start = async (code: string, { guildId = "g1", ownerId }: { guildId?: string | null; ownerId?: string } = {}) =>
    (await manager.create({ description: "d", code, commandId: null, ctx, guildId, ownerId })).id;
  /** A message in g1, and time for every event it sets off to be heard. */
  const message = async (fields: object = {}) => {
    client.emit("messageCreate", { guildId: "g1", author: { id: "z" }, ...fields });
    await settle();
  };
  return { client, store, manager, start, message };
}

const settle = () => new Promise((r) => setTimeout(r, 15));
/** Lets deliveries and the runs they start finish, without timers (for while they're faked). */
async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

/** How many tasks listen on the bus for each event. */
const hearers = (manager: TaskManager) =>
  Object.fromEntries([...((manager as any).taskBus.hearers as Map<string, Set<unknown>>)].map(([name, set]) => [name, set.size]));

/** Collects the warning lines Herald logs while it's on. */
function warnings() {
  const lines: { scope: string | null; text: string }[] = [];
  const off = bus.on("log", (e) => void (e.level === "warn" && lines.push({ scope: e.scope, text: e.text })));
  return { lines, off };
}

test("a task's event reaches the other tasks of its server listening for it, each with its own copy, after the sender goes on", async () => {
  const ctx = { heard: [] as { who: string; payload: any; event: any }[], order: [] as string[], payload: {} as any };
  const { manager, start, message } = setup(ctx);
  const listen = (who: string) =>
    `task.on("task:pet.died", (payload, event) => { ctx.order.push("${who}"); ctx.heard.push({ who: "${who}", payload, event }); payload.pet.name = "renamed by ${who}"; });`;
  await start(listen("a"));
  await start(listen("b"));
  await start(listen("in g2"), { guildId: "g2" });
  await start(listen("in no server"), { guildId: null });
  await start(`task.on("task:pet.dies", () => ctx.order.push("another event"));`);
  const sender = await start(
    `${listen("the sender")} task.on("messageCreate", () => { task.emit("pet.died", ctx.payload); ctx.order.push("sent"); ctx.payload.owner = "changed after"; });`,
  );
  ctx.payload = { owner: "u1", pet: { name: "Rex" }, feed: () => "a function" };
  await message();

  expect(ctx.order[0]).toBe("sent"); // emit returned before anyone heard it
  expect(ctx.heard.map((h) => h.who).sort()).toEqual(["a", "b", "in no server"]); // not g2's, nor the sender's own
  for (const h of ctx.heard) {
    // As it was when sent, without the function, and each its own: one listener's change doesn't reach another.
    expect(h.payload).toEqual({ owner: "u1", pet: { name: `renamed by ${h.who}` } });
    expect(h.event).toEqual({ name: "task:pet.died", taskId: sender, ownerId: null, guildId: "g1", at: expect.any(Number) });
  }
  expect(manager.pulse(sender)!.emits).toEqual(["task:pet.died"]);
});

test("a listener's failure is its own: the sender never sees it, and it counts toward the listener's switching off", async () => {
  const ctx = { went: [] as string[] };
  const { manager, store, start, message } = setup(ctx);
  const runs: { id: string; ok: boolean }[] = [];
  const off = bus.on("task.run", (e) => void runs.push({ id: e.id, ok: e.ok }));
  const listener = await start(`task.on("task:boom", () => { throw new Error("listener broke"); });`);
  const sender = await start(`task.on("messageCreate", () => { task.emit("boom"); ctx.went.push("on"); });`);
  await message();
  off();

  expect(ctx.went).toEqual(["on"]);
  expect(runs).toEqual([
    { id: sender, ok: true },
    { id: listener, ok: false },
  ]);
  expect(Object.fromEntries(manager.list().map((t) => [t.id, t.failures]))).toEqual({ [listener]: 1, [sender]: 0 });
  expect(store.getTask(listener)!.last_error).toContain("listener broke");
  expect(store.getTask(sender)!.last_error).toBeNull();
});

test("a listener switched off by failing is reported as Herald's own work, outside its sender's acting and log scope", async () => {
  const reported: unknown[] = [];
  const onFailure = () => void reported.push([acting.getStore()?.id ?? null, workScope.getStore() ?? null]);
  const { start, message } = setup({}, { onFailure });
  await start(`task.on("task:boom", () => { throw new Error("broke"); });`);
  await start(`task.on("messageCreate", () => task.emit("boom"));`, { ownerId: "c1" });
  for (let i = 0; i < 5; i++) await message();
  expect(reported).toEqual([[null, null]]);
});

test("a handler runs as its own task's owner, under its own log scope, whoever sent the event", async () => {
  const ctx = { seen: [] as unknown[], who: () => acting.getStore()?.id ?? null, scope: () => workScope.getStore() };
  const { start, message } = setup(ctx);
  const note = `ctx.seen.push([task.id, event.name, ctx.who(), ctx.scope()])`;
  const monarchs = await start(`
    task.on("task:ping", (_, event) => ${note});
    task.on("messageCreate", (m) => { if (m.from === "monarch") task.emit("pong"); });`);
  const colden = await start(
    `
    task.on("task:pong", (_, event) => ${note});
    task.on("messageCreate", (m) => { if (m.from === "c1") { ctx.seen.push(["c1 sends as", ctx.who()]); task.emit("ping"); } });`,
    { ownerId: "c1" },
  );
  const zed = await start(`task.on("task:ping", (_, event) => ${note});`, { ownerId: "c2" });

  // A courtier's task sends from inside its own run: the monarch's hears it as no one, and another courtier's as them.
  await message({ from: "c1" });
  expect(ctx.seen).toEqual([
    ["c1 sends as", "c1"],
    [monarchs, "task:ping", null, `task ${monarchs}`],
    [zed, "task:ping", "c2", `task ${zed}`],
  ]);
  // The monarch's task sends: the courtier's hears it as the courtier.
  ctx.seen.length = 0;
  await message({ from: "monarch" });
  expect(ctx.seen).toEqual([[colden, "task:pong", "c1", `task ${colden}`]]);
});

test("a Discord event a courtier's code fakes reaches the monarch's tasks still as that courtier, in the faker's chain", async () => {
  const ctx = {
    seen: [] as unknown[],
    who: () => acting.getStore()?.id ?? null,
    depth: () => currentChain().depth,
    client: null as unknown as EventEmitter,
  };
  const { client, start, message } = setup(ctx);
  ctx.client = client;
  const fake = { guildId: "g1", author: { id: "z" }, fake: true };
  await start(`task.on("messageCreate", (m) => { if (m.fake) ctx.seen.push([m.via, ctx.who(), ctx.depth()]); });`);
  await start(`task.on("messageCreate", (m) => { if (m.from === "c1") task.emit("go"); });`);
  await start(`task.on("task:go", () => ctx.client.emit("messageCreate", { ...${JSON.stringify(fake)}, via: "task" }));`, {
    ownerId: "c1",
  });

  await message({ from: "c1" }); // the courtier's task fakes one from a run one event along
  acting.run(courtier("c2"), () => client.emit("messageCreate", { ...fake, via: "decree" })); // a courtier's decree fakes one
  await settle();
  expect(ctx.seen).toEqual([
    ["task", "c1", 1],
    ["decree", "c2", 0],
  ]);
});

test("tasks setting each other off stop after three events in a row; the next is dropped, with a line in its sender's log", async () => {
  const ctx = { runs: [] as unknown[], chain: () => currentChain() };
  const { start, message } = setup(ctx);
  const { lines, off } = warnings();
  const ping = await start(`
    task.on("messageCreate", () => { ctx.runs.push(["message", ctx.chain()]); task.emit("ping"); });
    task.on("task:pong", () => { ctx.runs.push(["ping", ctx.chain()]); task.emit("ping"); });`);
  const pong = await start(`task.on("task:ping", () => { ctx.runs.push(["pong", ctx.chain()]); task.emit("pong"); });`);
  await message();
  off();

  const chain = [
    ["message", { task: ping, origin: null, depth: 0 }],
    ["pong", { task: pong, origin: ping, depth: 1 }],
    ["ping", { task: ping, origin: pong, depth: 2 }],
    ["pong", { task: pong, origin: ping, depth: 3 }],
  ];
  expect(ctx.runs).toEqual(chain);
  expect(lines).toEqual([{ scope: `task ${pong}`, text: droppedLine("task:pong") }]);
  // The next message starts a chain of its own.
  await message();
  expect(ctx.runs).toEqual([...chain, ...chain]);
});

test("answering through task.at stays in the handler's chain, so it stops too; a timer set by setup code begins one", async () => {
  const ctx = { runs: [] as unknown[], setupTimer: [] as number[], depth: () => currentChain().depth };
  const { start, message } = setup(ctx);
  const { lines, off } = warnings();
  await start(`
    task.on("messageCreate", () => task.emit("ping"));
    task.on("task:pong", () => { ctx.runs.push(["ping", ctx.depth()]); task.at(Date.now(), () => task.emit("ping")); });`);
  const pong = await start(`
    task.at(Date.now(), () => ctx.setupTimer.push(ctx.depth()));
    task.on("task:ping", () => { ctx.runs.push(["pong", ctx.depth()]); task.at(Date.now(), () => task.emit("pong")); });`);
  await message();
  await settle();
  off();

  expect(ctx.setupTimer).toEqual([0]);
  expect(ctx.runs).toEqual([
    ["pong", 1],
    ["ping", 2],
    ["pong", 3],
  ]);
  expect(lines).toEqual([{ scope: `task ${pong}`, text: droppedLine("task:pong") }]);
});

test("a timer a handler set three events along keeps that count, so what it sends is dropped; set up by setup after a restart, it's heard", async () => {
  const ctx = { heard: [] as number[], depth: () => currentChain().depth };
  const first = setup(ctx);
  const ticker = await first.start(`
    if (task.state.armed) task.every(1000, () => task.emit("tick"));
    task.on("task:arm", () => { task.state.armed = true; task.every(1000, () => task.emit("tick")); });`);
  await first.start(`task.on("messageCreate", () => task.emit("a1"));`);
  await first.start(`task.on("task:a1", () => task.emit("a2"));`);
  await first.start(`task.on("task:a2", () => task.emit("arm"));`);
  await first.start(`task.on("task:tick", () => ctx.heard.push(ctx.depth()));`);
  const { lines, off } = warnings();
  jest.useFakeTimers();
  try {
    first.client.emit("messageCreate", { guildId: "g1", author: { id: "z" } });
    await flush(); // arm is heard three events along
    jest.advanceTimersByTime(1000);
    await flush();
    first.manager.pauseAll();
    const second = setup(ctx, { store: first.store });
    await second.manager.restoreAll();
    jest.advanceTimersByTime(1000);
    await flush();
    second.manager.pauseAll();
  } finally {
    jest.useRealTimers();
    off();
  }
  expect(lines).toEqual([{ scope: `task ${ticker}`, text: droppedLine("task:tick") }]);
  expect(ctx.heard).toEqual([1]);
});

test("setup code set up from inside a chain goes on it, so what it sends counts from there; the timers it sets start afresh", async () => {
  const ctx = {
    depths: [] as unknown[],
    depth: () => currentChain().depth,
    swap: async (_: string): Promise<unknown> => null,
    make: async (_: string): Promise<unknown> => null,
  };
  const { manager, start, message } = setup(ctx);
  const swapped = await start(`task.on("task:never", () => {});`);
  ctx.swap = (code) => manager.update(swapped, { code });
  ctx.make = (code) => start(code);
  await start(`task.on("task:born", (_, e) => ctx.depths.push(["heard", e.taskId === "${swapped}" ? "swapped" : "made", ctx.depth()]));`);
  await start(`task.on("messageCreate", () => task.emit("swap"));`);
  // Only a decree a task issued sets a task up from inside a chain (a hop on from its handler); this handler stands in for one.
  const setupCode = (name: string) =>
    `ctx.depths.push(["${name} setup", ctx.depth()]); task.emit("born"); task.at(Date.now(), () => ctx.depths.push(["${name} timer", ctx.depth()]));`;
  await start(
    `task.on("task:swap", async () => { await ctx.swap(${JSON.stringify(setupCode("swapped"))}); await ctx.make(${JSON.stringify(setupCode("made"))}); });`,
  );
  await message(); // the update and the new task's setup run one event along
  await settle();
  expect(new Set(ctx.depths)).toEqual(
    new Set([
      ["swapped setup", 1],
      ["made setup", 1],
      ["heard", "swapped", 2],
      ["heard", "made", 2],
      ["swapped timer", 0],
      ["made timer", 0],
    ]),
  );

  // Set up at the hop limit, its setup's event would be one too many: dropped, as any would be. Its timer starts afresh.
  ctx.depths.length = 0;
  await inChain({ task: null, origin: "tx", depth: MAX_HOPS }, "tx", () => start(setupCode("deep")));
  await settle();
  expect(new Set(ctx.depths)).toEqual(
    new Set([
      ["deep setup", MAX_HOPS],
      ["deep timer", 0],
    ]),
  );
});

test("what setup code and timers send is heard one hop on, as each listener's owner, even from a task a courtier's decree made", async () => {
  const where = () => [acting.getStore()?.id ?? null, workScope.getStore(), currentChain().depth];
  const ctx = {
    seen: [] as unknown[],
    setup: [] as unknown[],
    where,
    note: (id: string, name: string) => ctx.seen.push([id, name, ...where()]),
  };
  const { client, start } = setup(ctx);
  const listen = `for (const e of ["born", "tick", "every", "poked"]) task.on("task:" + e, (_, event) => ctx.note(task.id, event.name));`;
  const monarchs = await start(listen);
  const zed = await start(listen, { ownerId: "c2" });
  await start(`task.on("messageCreate", () => task.emit("poke"));`);

  jest.useFakeTimers();
  try {
    // Made by a courtier's decree: its setup runs as them, under its own log scope, beginning a chain.
    const sender = await workScope.run("cmd 7", () =>
      acting.run(courtier("c1"), () =>
        start(
          `
          ctx.setup.push(ctx.where());
          task.emit("born");
          task.at(Date.now(), () => task.emit("tick"));
          task.every(1000, () => task.emit("every"));
          task.on("task:poke", () => task.every(1000, () => task.emit("poked")));`,
          { ownerId: "c1" },
        ),
      ),
    );
    expect(ctx.setup).toEqual([["c1", `task ${sender}`, 0]]);
    client.emit("messageCreate", { guildId: "g1", author: { id: "z" } }); // poke, heard at depth 1: its timer's runs stay there
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();
  } finally {
    jest.useRealTimers();
  }
  await settle();

  const heard = (name: string, depth: number) => [
    [monarchs, `task:${name}`, null, `task ${monarchs}`, depth],
    [zed, `task:${name}`, "c2", `task ${zed}`, depth],
  ];
  const sorted = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).sort();
  expect(sorted(ctx.seen)).toEqual(sorted([...heard("born", 1), ...heard("tick", 1), ...heard("every", 1), ...heard("poked", 2)]));
});

test("Herald's events go one hop along the chain of the code that sends them; a dropped one is logged by the task that ran it", async () => {
  const ctx = { runs: [] as unknown[], chain: () => currentChain(), announce: (_: string) => {} };
  const { manager, start, message } = setup(ctx);
  ctx.announce = (name) => manager.emitHerald(name, { by: "herald" }, "g1");
  const { lines, off } = warnings();
  await start(`task.on("messageCreate", () => task.emit("h1"));`);
  await start(`task.on("task:h1", () => { ctx.announce("status"); task.emit("h2"); });`);
  await start(`task.on("task:h2", () => task.emit("h3"));`);
  const fourth = await start(`task.on("task:h3", () => { for (let i = 0; i < 25; i++) ctx.announce("status"); });`);
  const hearer = await start(`task.on("herald:status", (payload) => ctx.runs.push([payload, ctx.chain()]));`);
  await message();
  ctx.announce("status"); // from no task's code: a chain of its own
  await settle();
  off();

  expect(ctx.runs).toEqual([
    [{ by: "herald" }, { task: hearer, origin: null, depth: 2 }], // second's run was one along
    [{ by: "herald" }, { task: hearer, origin: null, depth: 1 }],
  ]);
  // Fourth's run was three along: its drops are its own console's lines, held to its limit of twenty a run.
  expect(lines).toEqual(Array(20).fill({ scope: `task ${fourth}`, text: droppedLine("herald:status") }));
});

test("cancelling or updating a task takes its event listeners away with the rest; a stopped task sends nothing", async () => {
  const ctx = { heard: [] as string[] };
  const { manager, start, message } = setup(ctx);
  const listener = await start(`task.on("task:x", () => ctx.heard.push("old"));`);
  await start(`task.on("messageCreate", (m) => { if (m.last) task.done(); task.emit("x"); });`);

  await manager.update(listener, { code: `task.on("task:x", () => ctx.heard.push("new"));` });
  await message();
  expect(ctx.heard).toEqual(["new"]);
  expect(manager.pulse(listener)!.events).toEqual(["task:x"]);

  await message({ last: true }); // the sender finishes, then tries to send
  expect(ctx.heard).toEqual(["new"]);

  manager.cancel(listener);
  expect(hearers(manager)).toEqual({});
});

test("a failed update leaves just the old code's event listeners; a failed setup, or one that finishes the task, leaves none", async () => {
  const ctx = { heard: [] as string[] };
  const { manager, start, message } = setup(ctx);
  const listener = await start(`task.on("task:x", () => ctx.heard.push("old"));`);
  await start(`task.on("messageCreate", () => task.emit("x"));`);
  const update = await manager.update(listener, {
    code: `task.on("task:x", () => ctx.heard.push("new")); task.on("task:y", () => {}); throw new Error("bad edit");`,
  });
  expect(update?.rolledBack).toBe(true);
  await start(`task.on("task:z", () => {}); throw new Error("bad setup");`);
  await start(`task.on("task:z", () => {}); task.done();`);

  expect(hearers(manager)).toEqual({ "task:x": 1 });
  await message();
  expect(ctx.heard).toEqual(["old"]);
});

test("a task that has stopped can't listen, set timers or expose state any more, from a handler still running when it stopped", async () => {
  let open!: () => void;
  const ctx = { gate: new Promise<void>((r) => (open = r)), fired: [] as string[] };
  const { client, manager, start, message } = setup(ctx);
  const late = `
    await ctx.gate;
    task.on("task:x", () => ctx.fired.push("bus"));
    task.on("guildMemberAdd", () => ctx.fired.push("client"));
    task.every(1000, () => ctx.fired.push("every"));
    task.at(Date.now() + 60_000, () => ctx.fired.push("at"));
    task.expose("late");`;
  const finished = await start(`task.on("messageCreate", async (m) => { if (!m.finish) return; task.done(); ${late} });`);
  const swapped = await start(`task.on("messageCreate", async (m) => { if (!m.swap) return; ${late} });`);
  await start(`task.on("messageCreate", (m) => { if (m.send) task.emit("x"); });`);
  // The two runs that stop, kept to look at once the manager has let go of them.
  const stopping: TaskRun[] = [finished, swapped].map((id) => (manager as any).running.get(id));

  await message({ finish: true });
  await message({ swap: true });
  await manager.update(swapped, { code: `task.on("task:y", () => {});` }); // while its old handler waits
  open();
  await settle();
  await message({ send: true });
  client.emit("guildMemberAdd", { guild: { id: "g1" } });
  await settle();

  expect(ctx.fired).toEqual([]);
  expect(hearers(manager)).toEqual({ "task:y": 1 });
  expect(client.listenerCount("guildMemberAdd")).toBe(0);
  for (const run of stopping) {
    expect(run.pulse()).toMatchObject({ every: [], nextRunAt: null, exposes: [] }); // no timer was set, nothing exposed
    expect([(run as any).intervals.size, (run as any).timers.size]).toEqual([0, 0]);
    run.clear(); // (in case one was, so it doesn't outlive the test)
  }
});

test("a courtier's event handler still runs as the courtier after a restart, an update and a rolled-back update", async () => {
  const ctx = { seen: [] as unknown[], who: () => acting.getStore()?.id ?? null };
  const first = setup(ctx);
  const listener = await first.start(`task.on("task:ping", () => ctx.seen.push(["v1", ctx.who()]));`, { ownerId: "c1" });
  await first.start(`task.on("messageCreate", () => task.emit("ping"));`);
  first.manager.pauseAll();

  const { manager, message } = setup(ctx, { store: first.store });
  expect(await manager.restoreAll()).toMatchObject({ restored: 2 });
  await message();
  // Changed from the panel, which acts as the monarch.
  const asPanel = <T>(fn: () => T) => acting.run({ id: "m", role: "monarch", name: "admin UI" }, fn);
  await asPanel(() => manager.update(listener, { code: `task.on("task:ping", () => ctx.seen.push(["v2", ctx.who()]));` }));
  await message();
  const failed = await asPanel(() =>
    manager.update(listener, { code: `task.on("task:ping", () => ctx.seen.push(["v3", ctx.who()])); throw new Error("bad");` }),
  );
  expect(failed?.rolledBack).toBe(true);
  await message();

  expect(ctx.seen).toEqual([
    ["v1", "c1"],
    ["v2", "c1"],
    ["v2", "c1"],
  ]);
});

test("event names and payloads are checked: a bad one throws in the code that sends or listens for it", async () => {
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
  const { start } = setup(ctx);
  await start(`
    ctx.tries(() => task.emit("${"a".repeat(64)}", { n: 1 }));
    ctx.tries(() => task.emit("pet.died-2_X"));
    ctx.tries(() => task.on("herald:status.changed", () => {}));
    ctx.tries(() => task.emit("exactly", { s: "x".repeat(16 * 1024 - 8) }));
    ctx.tries(() => task.emit(""));
    ctx.tries(() => task.emit("a b"));
    ctx.tries(() => task.emit("${"a".repeat(65)}"));
    ctx.tries(() => task.emit("task:pet.died"));
    ctx.tries(() => task.emit(7));
    ctx.tries(() => task.on("task:", () => {}));
    ctx.tries(() => task.on("task:a b", () => {}));
    ctx.tries(() => task.emit("big", { s: "x".repeat(16 * 1024) }));
    ctx.tries(() => { const loop = {}; loop.self = loop; task.emit("loop", loop); });
    ctx.tries(() => task.emit("fn", () => 1));
  `);
  const [fine, badNames, badListens, badPayloads] = [
    ctx.results.slice(0, 4),
    ctx.results.slice(4, 9),
    ctx.results.slice(9, 11),
    ctx.results.slice(11),
  ];
  expect(fine).toEqual(["ok", "ok", "ok", "ok"]);
  for (const e of badNames) expect(e).toStartWith(`An event's name is 1 to 64 letters, digits, ".", "_" or "-", given without "task:"`);
  expect(badNames[3]).toEndWith('got "task:pet.died".');
  for (const e of badListens) expect(e).toStartWith(`An event to listen for is "task:" or "herald:", then 1 to 64 letters`);
  expect(badPayloads[0]).toBe("An event's payload is at most 16 KB of JSON; this one is 16.0 KB. Send ids, and look the rest up.");
  expect(badPayloads[1]).toStartWith("An event's payload must be JSON: ");
  expect(badPayloads[2]).toStartWith("An event's payload must be JSON: ");
});

test("Herald sends its own events to a server's tasks, and the Discord client can't fake a task's", async () => {
  const ctx = { heard: [] as unknown[] };
  const { client, manager, start } = setup(ctx);
  await start(
    `task.on("herald:status.changed", (payload, event) => ctx.heard.push([payload, event])); task.on("task:pet.died", () => ctx.heard.push("faked"));`,
  );
  await start(`task.on("herald:status.changed", () => ctx.heard.push("another server's"));`, { guildId: "g2" });

  manager.emitHerald("status.changed", { userId: "u1", status: "away" }, "g1");
  client.emit("task:pet.died", {});
  await settle();
  expect(ctx.heard).toEqual([
    [
      { userId: "u1", status: "away" },
      { name: "herald:status.changed", taskId: null, ownerId: null, guildId: "g1", at: expect.any(Number) },
    ],
  ]);
  expect(() => manager.emitHerald("status changed", {}, "g1")).toThrow('got "status changed"');
});

test("a task's pulse and listing name the task events it hears and the ones it has sent lately, as task.on takes them", async () => {
  const { manager, start, message } = setup({});
  const id = await start(`
    task.on("messageCreate", (m) => { for (const name of m.names) task.emit(name); });
    task.on("task:pet.fed", () => {});
    task.on("herald:status", () => {});
    task.on("messageCreate", () => {});`);
  await message({ names: ["pet.died", "pet.born"] });
  expect(manager.pulse(id)).toMatchObject({
    events: ["messageCreate", "task:pet.fed", "herald:status"],
    emits: ["task:pet.died", "task:pet.born"],
  });
  expect(manager.list()).toEqual([
    expect.objectContaining({ id, hears: ["task:pet.fed", "herald:status"], emits: ["task:pet.died", "task:pet.born"] }),
  ]);

  // The latest sixteen names are kept, each where it was last sent.
  await message({ names: [...Array.from({ length: 20 }, (_, i) => `n${i}`), "pet.died"] });
  const { emits } = manager.pulse(id)!;
  expect(emits).toEqual([...Array.from({ length: 15 }, (_, i) => `task:n${i + 5}`), "task:pet.died"]);
});

test("an event is Discord's own only with no one acting, no work scope and no chain under way; running code's needs no one acting to show", () => {
  const both = () => [fromDiscord(), firedByCode()];
  expect(both()).toEqual([true, false]); // the gateway, or Herald by itself
  expect(acting.run(courtier("c1"), both)).toEqual([false, false]); // a courtier's own listener, run as them by the listener guard
  expect(workScope.run("cmd 9", both)).toEqual([false, true]); // a decree's code
  expect(inChain(START, "tabcd", both)).toEqual([false, true]); // a task's code
  expect(beginChain(() => workScope.exit(both))).toEqual([true, false]);
});
