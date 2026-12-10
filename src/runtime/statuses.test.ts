import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { acting, outsideActing, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import { buildCtx, type HeraldCtx } from "./ctx.ts";
import { Statuses } from "./statuses.ts";
import { droppedLine } from "./tasks/bus.ts";
import { currentChain } from "./tasks/chain.ts";
import { TaskManager } from "./tasks/index.ts";

const MONARCH = "100000000000000001";
const ZED = "300000000000000003";
const UNA = "300000000000000004";
const monarch: Requester = { id: MONARCH, role: "monarch", name: "Queen" };
const courtier = (id: string): Requester => ({ id, role: "courtier", name: id });

afterEach(() => jest.useRealTimers());

/**
 * Herald's statuses and tasks, wired as Herald wires them: statuses announce through the tasks' bus, and tasks run as
 * their owners. `ctxFor` is the ctx code gets (in g1, or the server given), with `extras` for tests; `start` adds a task.
 */
function setup() {
  const client = new EventEmitter();
  const store = new Store(openDb(":memory:"));
  let manager!: TaskManager<HeraldCtx>;
  const statuses = new Statuses({
    store,
    announce: (name, payload, guildId) => manager.emitHerald(name, payload, guildId),
    outside: outsideActing,
  });
  const extras: Record<string, unknown> = {};
  const ctxFor = async (requester: Requester, guildId: string | null = "g1") =>
    Object.assign(
      await buildCtx({
        client: client as never,
        claude: {} as never,
        store,
        monarchId: MONARCH,
        tasks: manager,
        personas: new Personas({ channels: { cache: new Map() } } as never),
        statuses,
        requester,
        guild: guildId ? ({ id: guildId, members: { fetch: async () => null } } as never) : null,
        channel: null,
      }),
      extras,
    );
  manager = new TaskManager<HeraldCtx>({
    client,
    store,
    botId: () => "bot",
    taskCtx: async (row, from) => from ?? ctxFor(row.owner_id ? courtier(row.owner_id) : monarch, row.guild_id),
    runAs: (row, fn) => (row.owner_id ? acting.run(courtier(row.owner_id), fn) : fn()),
    outside: outsideActing,
  });
  const start = async (code: string, { ownerId, guildId = "g1" }: { ownerId?: string; guildId?: string } = {}) =>
    (
      await manager.create({
        description: "d",
        code,
        commandId: null,
        ctx: await ctxFor(ownerId ? courtier(ownerId) : monarch, guildId),
        guildId,
        ownerId,
      })
    ).id;
  const message = async () => {
    client.emit("messageCreate", { guildId: "g1", author: { id: "z" } });
    await settle();
  };
  return { store, statuses, manager, ctxFor, extras, start, message };
}

const settle = () => new Promise((r) => setTimeout(r, 15));

test("a status is set, set again, listed, found and cleared in the caller's server only", async () => {
  const { store, ctxFor } = setup();
  const ctx = await ctxFor(monarch);
  jest.useFakeTimers();
  ctx.status.set(ZED, "infected", { for: 60_000 });
  const [first] = ctx.status.list({ id: ZED }); // a member or a user does as well as an id
  jest.advanceTimersByTime(10);
  expect(first).toEqual({ name: "infected", since: expect.any(Number), until: first!.since + 60_000 });
  ctx.status.set({ id: ZED }, "infected", { for: 120_000 }); // again: only when it ends changes
  ctx.status.set(ZED, "cursed");
  ctx.status.set(UNA, "infected", { for: 5 }); // shorter than a second lasts a second
  expect(ctx.status.list(ZED)).toEqual([
    { name: "infected", since: first!.since, until: expect.any(Number) },
    { name: "cursed", since: expect.any(Number), until: null },
  ]);
  expect(ctx.status.list(ZED)[0]!.until! - first!.since).toBeGreaterThanOrEqual(120_000);
  const una = ctx.status.list(UNA)[0]!;
  expect(una.until! - una.since).toBe(1000);
  // However long it's asked for, it ends on a real date, a whole ms: at most ten years on.
  ctx.status.set(UNA, "forever", { for: 1e300 });
  ctx.status.set(UNA, "odd", { for: 1500.6 });
  const named = (name: string) => ctx.status.list(UNA).find((v) => v.name === name)!;
  const [forever, odd] = [named("forever"), named("odd")];
  expect([forever!.until! - forever!.since, odd!.until! - odd!.since]).toEqual([10 * 365 * 24 * 60 * 60 * 1000, 1501]);
  expect(Number.isInteger(forever!.until)).toBe(true);
  expect([ctx.status.has(ZED, "infected"), ctx.status.has(ZED, "blessed")]).toEqual([true, false]);
  expect(ctx.status.who("infected")).toEqual([ZED, UNA]);
  expect(store.statusesOf("g1", ZED).map((r) => [r.name, r.by_user, r.by_task])).toEqual([
    ["infected", MONARCH, null],
    ["cursed", MONARCH, null],
  ]);

  const elsewhere = await ctxFor(monarch, "g2");
  expect([elsewhere.status.has(ZED, "infected"), elsewhere.status.who("infected"), elsewhere.status.list(ZED)]).toEqual([false, [], []]);
  expect(elsewhere.status.clear(ZED, "infected")).toBe(false);
  expect([ctx.status.clear(ZED, "infected"), ctx.status.clear(ZED, "infected")]).toEqual([true, false]);
  expect(ctx.status.who("infected")).toEqual([UNA]);
  const nowhere = await ctxFor(monarch, null);
  expect(() => nowhere.status.has(ZED, "cursed")).toThrow("ctx.status works on a server's members, and this code has no server");
});

test("what code hands ctx.status is checked and read once, as the caller, and only plain strings and numbers are kept", async () => {
  const { store, ctxFor } = setup();
  const ctx = await ctxFor(courtier("c1"));
  const ran: unknown[] = [];
  const who = () => acting.getStore()?.id ?? null;
  const member = {
    get id() {
      ran.push(["id", who()]);
      return ZED;
    },
  };
  const opts = {
    get for() {
      ran.push(["for", who()]);
      return 5000;
    },
  };
  acting.run(courtier("c1"), () => ctx.status.set(member, "cursed", opts));
  expect(ran).toEqual([
    ["id", "c1"],
    ["for", "c1"],
  ]);
  expect(store.statusesOf("g1", ZED).map((r) => [typeof r.user_id, r.name, r.by_user])).toEqual([["string", "cursed", "c1"]]);

  const sly = { toString: () => String(ran.push("toString")) };
  const bad: [() => unknown, string][] = [
    [() => ctx.status.set(ZED, sly as never), "A status's name is 1 to 32 lowercase letters"],
    [() => ctx.status.set(ZED, "Bad Name"), 'got "Bad Name"'],
    [() => ctx.status.set(ZED, "x".repeat(33)), "A status's name"],
    [() => ctx.status.set("nope", "cursed"), "ctx.status takes a member, a user or a user id."],
    [() => ctx.status.set({ id: 7 }, "cursed"), "ctx.status takes a member"],
    [() => ctx.status.set(ZED, "cursed", "soon" as never), "options are an object"],
    [() => ctx.status.set(ZED, "cursed", { for: Number.NaN }), "`for` is a number of ms"],
    [() => ctx.status.set(ZED, "cursed", { for: "60000" as never }), "`for` is a number of ms"],
    [() => ctx.status.who(sly as never), "A status's name"],
  ];
  for (const [call, message] of bad) expect(call).toThrow(message);
  expect(ran).toHaveLength(2); // nothing more of theirs ran
});

test("statuses end on time, with one timer at a time, set again as statuses are set and cleared", async () => {
  jest.useFakeTimers();
  const store = new Store(openDb(":memory:"));
  const ended: unknown[] = [];
  const statuses = new Statuses({ store, announce: (name, payload) => void (name === "status.end" && ended.push(payload)) });
  const timers = () => (statuses as any).timers.size as number;
  statuses.start();
  expect(timers()).toBe(0);
  statuses.set("g1", ZED, "short", 3000, MONARCH);
  statuses.set("g1", ZED, "long", 10_000, MONARCH);
  statuses.set("g1", UNA, "mid", 5000, MONARCH);
  expect([timers(), (statuses as any).armedFor - Date.now()]).toEqual([1, 3000]);
  expect(statuses.clear("g1", ZED, "short")).toBe(true); // set, then cleared before it ends: the timer moves on
  expect([timers(), (statuses as any).armedFor - Date.now()]).toEqual([1, 5000]);
  jest.advanceTimersByTime(5000);
  expect(ended).toEqual([
    { userId: ZED, status: "short", reason: "cleared" },
    { userId: UNA, status: "mid", reason: "expired" },
  ]);
  jest.advanceTimersByTime(5000);
  expect(ended).toHaveLength(3);
  expect(timers()).toBe(0);

  // Many at once: each ends on time, in order, with never more than one timer.
  for (let i = 0; i < 40; i++) statuses.set("g1", String(400000000000000000n + BigInt(i)), "wave", 1000 + ((i * 7919) % 30_000), MONARCH);
  for (let t = 0; t < 32; t++) {
    jest.advanceTimersByTime(1000);
    expect(timers()).toBeLessThanOrEqual(1);
  }
  expect(ended).toHaveLength(43);
  expect(store.statusesInUse("g1")).toEqual([]);
  statuses.stop();
});

test("a status whose time is up counts as gone at once, before its end is announced", () => {
  jest.useFakeTimers();
  const store = new Store(openDb(":memory:"));
  const statuses = new Statuses({ store, announce: () => {} }); // not started: nothing sweeps
  statuses.set("g1", ZED, "blink", 1000, MONARCH);
  jest.advanceTimersByTime(1500);
  expect([statuses.has("g1", ZED, "blink"), statuses.list("g1", ZED), statuses.who("g1", "blink"), statuses.inUse("g1")]).toEqual([
    false,
    [],
    [],
    [],
  ]);
});

test("tasks hear a status begin once and end, with its payload, a hop along the chain of the code that set or cleared it", async () => {
  const { start, message, extras } = setup();
  const heard: unknown[] = [];
  extras.heard = heard;
  extras.depth = () => currentChain().depth;
  extras.zed = ZED;
  await start(`
    task.on("herald:status.start", (p, e) => ctx.heard.push(["start", p, e.name, e.taskId, ctx.depth()]));
    task.on("herald:status.end", (p) => ctx.heard.push(["end", p, ctx.depth()]));`);
  await start(`
    task.on("messageCreate", () => {
      ctx.status.set(ctx.zed, "cursed", { for: 60_000 });
      ctx.status.set(ctx.zed, "cursed", { for: 90_000 }); // again: no second start
      ctx.status.clear(ctx.zed, "cursed");
    });
    task.on("herald:status.start", () => ctx.heard.push("the setter heard its own"));`);
  await message();
  // Heard once each by the listener (a Herald event: no sending task), never by the task whose code set and cleared it.
  expect(heard).toEqual([
    ["start", { userId: ZED, status: "cursed", until: expect.any(Number) }, "herald:status.start", null, 1],
    ["end", { userId: ZED, status: "cursed", reason: "cleared" }, 1],
  ]);
});

test("tasks setting statuses at each other stop at the hop limit, the next announcement dropped in the setter's log", async () => {
  const { start, message, extras } = setup();
  const runs: unknown[] = [];
  Object.assign(extras, { runs, zed: ZED, depth: () => currentChain().depth });
  const lines: { scope: string | null; text: string }[] = [];
  const off = bus.on("log", (e) => void (e.level === "warn" && lines.push({ scope: e.scope, text: e.text })));
  await start(`
    task.on("messageCreate", () => ctx.status.set(ctx.zed, "it"));
    task.on("herald:status.end", () => { ctx.runs.push(["tagger", ctx.depth()]); ctx.status.set(ctx.zed, "it"); });`);
  const untagger = await start(
    `task.on("herald:status.start", () => { ctx.runs.push(["untagger", ctx.depth()]); ctx.status.clear(ctx.zed, "it"); });`,
  );
  await message();
  off();
  expect(runs).toEqual([
    ["untagger", 1],
    ["tagger", 2],
    ["untagger", 3],
  ]);
  expect(lines).toEqual([{ scope: `task ${untagger}`, text: droppedLine("herald:status.end") }]);
});

test("an expiry starts a chain afresh, heard by every task, the one that set the status too", async () => {
  jest.useFakeTimers();
  const { statuses, start, extras } = setup();
  const heard: unknown[] = [];
  Object.assign(extras, { heard, zed: ZED, depth: () => currentChain().depth });
  statuses.start();
  await start(`
    task.on("herald:status.end", (p) => ctx.heard.push([p.reason, ctx.depth()]));
    ctx.status.set(ctx.zed, "blink", { for: 1000 });`);
  jest.advanceTimersByTime(1000);
  jest.useRealTimers();
  await settle();
  expect(heard).toEqual([["expired", 1]]);
  statuses.stop();
});

test("a courtier's code may set and clear anyone's statuses, the monarch's and those the monarch set", async () => {
  const { ctxFor } = setup();
  const queen = await ctxFor(monarch);
  const colden = await ctxFor(courtier("c1"));
  queen.status.set(ZED, "knighted");
  colden.status.set(MONARCH, "jester");
  expect([colden.status.clear(ZED, "knighted"), queen.status.has(MONARCH, "jester")]).toEqual([true, true]);
});

/** Statuses (not started, so nothing sweeps) that note each announcement: its name, payload, log scope and who's acting. */
function noting() {
  const store = new Store(openDb(":memory:"));
  const said: unknown[] = [];
  const statuses = new Statuses({
    store,
    announce: (name, payload) => void said.push([name, payload, workScope.getStore() ?? null, acting.getStore()?.id ?? null]),
    outside: outsideActing,
  });
  return { store, statuses, said };
}

test("setting or clearing a status whose time is up, before it's swept, announces its end first, once, as no one's doing", () => {
  jest.useFakeTimers();
  const { statuses, said } = noting();
  const asColden = <T>(fn: () => T) => workScope.run("cmd 7", () => acting.run(courtier("c1"), fn));
  asColden(() => statuses.set("g1", ZED, "blink", 1000, "c1"));
  jest.advanceTimersByTime(1500);
  asColden(() => statuses.set("g1", ZED, "blink", 1000, "c1")); // its time was up: it ends, then begins again
  jest.advanceTimersByTime(1500);
  expect(asColden(() => statuses.clear("g1", ZED, "blink"))).toBe(false); // its time was up: it ends, and wasn't there to clear
  const start = (until: unknown) => ["status.start", { userId: ZED, status: "blink", until }, "cmd 7", "c1"];
  const expired = ["status.end", { userId: ZED, status: "blink", reason: "expired" }, null, null]; // outside the decree's scope and acting
  expect(said).toEqual([start(expect.any(Number)), expired, start(expect.any(Number)), expired]);
});

test("setting a status in its last millisecond judges it by one moment: it's set again, not ended and begun", () => {
  const { store, statuses, said } = noting();
  statuses.set("g1", ZED, "blink", 1000, MONARCH);
  const ends = store.statusesOf("g1", ZED)[0]!.expires_at!;
  const clock = spyOn(Date, "now")
    .mockReturnValueOnce(ends - 1)
    .mockReturnValue(ends); // a later read would find it ended
  try {
    statuses.set("g1", ZED, "blink", 1000, MONARCH);
  } finally {
    clock.mockRestore();
  }
  expect(said.map((s) => (s as unknown[])[0])).toEqual(["status.start"]);
  expect(store.statusesOf("g1", ZED, ends - 1)[0]!.expires_at).toBe(ends + 999);
});
