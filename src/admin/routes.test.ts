import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Collection } from "discord.js";
import { Herald } from "../bot/herald.ts";
import { openDb, Store } from "../db/index.ts";
import { bus, type EventType, type HeraldEvents } from "../util/events.ts";
import type {
  CourtChange,
  DecreeDetail,
  DecreeSummary,
  InboxResponse,
  OrderDetail,
  OrderSummary,
  OverviewResponse,
  TaskDetail,
  TaskSummary,
  UsageResponse,
  UserDetail,
  UserSummary,
} from "./api.ts";
import { lastDays } from "./queries.ts";
import { type AdminServer, startAdmin } from "./server.ts";

const TOKEN = "a-long-enough-admin-token-for-tests";
const MONARCH = "100000000000000001";
const COURTIER = "200000000000000002";
const STRANGER = "300000000000000003";

const store = new Store(openDb(":memory:"));
const general = { id: "400000000000000004", name: "general" };
const guild = { id: "g1", channels: { cache: new Collection([[general.id, general]]) } };
const client = Object.assign(new EventEmitter(), {
  user: { id: "999" },
  isReady: () => true,
  ws: { ping: 42 },
  guilds: { cache: new Collection([["g1", guild]]) },
  channels: { cache: new Collection() },
  users: { cache: new Collection([[MONARCH, { username: "queen" }]]) },
}) as any;
const herald = new Herald({ client, store, monarchId: MONARCH, agent: {} as any });

const usage = { model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const inbound = {
  at: 0,
  userName: "",
  guildId: null,
  channelId: "c1",
  isDm: true,
  text: "",
  handledAs: "ignored" as const,
  commandId: null,
};
const ids = {} as { monarchDecree: number; courtierDecree: number; oldDecree: number; courtierTask: string };

/** Local times on two days, an hour apart across midnight, so bucketing by local day can be checked. */
const LATE = new Date(2026, 10, 30, 23, 30);
const EARLY = new Date(2026, 11, 1, 0, 30);

let admin: AdminServer;
let cookie: string;

beforeAll(async () => {
  store.addCourtier(COURTIER, "Colden");
  ids.monarchDecree = store.insertCommand({ channelId: "c1", text: "ring the bell", userId: MONARCH });
  ids.courtierDecree = store.insertCommand({ channelId: "c1", text: "count the sheep", userId: COURTIER });
  ids.oldDecree = store.insertCommand({ channelId: "c1", text: "from before givers were recorded" });
  store.appendCommandCode(ids.courtierDecree, { tool: "create_task", description: "sheep counter", code: "task.on('x', () => {})" });
  ids.courtierTask = (
    await herald.tasks.create({
      description: "count sheep",
      code: "task.every(60_000, () => {})",
      commandId: ids.courtierDecree,
      ctx: {} as any,
      ownerId: COURTIER,
    })
  ).id;
  store.insertTask({ id: "tmona", description: "the monarch's, dormant", code: "", commandId: ids.monarchDecree });

  setSystemTime(LATE);
  store.recordUsage({ source: "decree", commandId: ids.courtierDecree, ...usage, costUsd: 1 });
  store.recordUsage({ source: "ai", taskId: ids.courtierTask, ...usage, costUsd: 0.5 }); // the courtier's task
  setSystemTime(EARLY);
  store.recordUsage({ source: "ai", taskId: "tmona", ...usage, costUsd: 0.25 }); // the monarch's task
  store.recordUsage({ source: "ai", ...usage, costUsd: 0.1 }); // attached to nothing: the monarch's
  store.recordUsage({ source: "decree", commandId: ids.oldDecree, ...usage, costUsd: 0.05 }); // no giver recorded: the monarch's
  setSystemTime();

  store.logInbound({ ...inbound, at: 1000, userId: STRANGER, userName: "Zed", text: "let me in" });
  store.logInbound({
    ...inbound,
    at: 2000,
    userId: COURTIER,
    userName: "colden_",
    text: "@herald count the sheep",
    isDm: false,
    guildId: "g1",
    handledAs: "decree",
    commandId: ids.courtierDecree,
  });

  admin = startAdmin(herald, { host: "127.0.0.1", port: 0, token: TOKEN, staticDir: "/nonexistent" });
  const res = await fetch(`${admin.url}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: TOKEN }),
  });
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

afterAll(async () => {
  herald.tasks.pauseAll();
  await admin.stop();
});

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(admin.url + path, {
    method: init.method ?? "GET",
    headers: { cookie, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: res.status, data: (await res.json()) as T };
}
const get = async <T>(path: string) => (await call<T>(path)).data;

/** The next `type` event on the bus that `match` accepts. */
function nextEvent<K extends EventType>(type: K, match: (e: HeraldEvents[K]) => boolean): Promise<HeraldEvents[K]> {
  return new Promise((resolve) => {
    const off = bus.on(type, (e) => {
      if (!match(e)) return;
      off();
      resolve(e);
    });
  });
}

test("spend is charged to whoever gave the decree, else the task's owner, else the monarch", async () => {
  const { byUser } = await get<UsageResponse>(`/api/usage?from=0&to=${Date.now() + 1}`);
  expect(byUser).toEqual([
    { userId: COURTIER, name: "Colden", cost: 1.5, calls: 2 },
    { userId: MONARCH, name: "queen", cost: 0.4, calls: 3 },
  ]);
});

test("spend is bucketed by local day and split by source; models are totalled", async () => {
  const { byDay, byModel } = await get<UsageResponse>(`/api/usage?from=${+LATE - 1}&to=${+EARLY + 1}`);
  expect(byDay).toEqual([
    { day: "2026-11-30", source: "ai", cost: 0.5, calls: 1 },
    { day: "2026-11-30", source: "decree", cost: 1, calls: 1 },
    { day: "2026-12-01", source: "ai", cost: 0.35, calls: 2 },
    { day: "2026-12-01", source: "decree", cost: 0.05, calls: 1 },
  ]);
  expect(byModel).toEqual([{ model: "m", cost: 1.9, calls: 5, input: 5, output: 5 }]);
});

test("users come from messages, decrees and the court, with the monarch always listed", async () => {
  const users = await get<UserSummary[]>("/api/users");
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  expect(Object.keys(byId).sort()).toEqual([MONARCH, COURTIER, STRANGER]);
  expect(byId[MONARCH]).toMatchObject({ name: "queen", role: "monarch", decrees: 2, activeTasks: 1, spend: 0.4 });
  expect(byId[COURTIER]).toMatchObject({ name: "Colden", role: "courtier", decrees: 1, activeTasks: 1, spend: 1.5 });
  expect(byId[STRANGER]).toMatchObject({ name: "Zed", role: "stranger", decrees: 0, activeTasks: 0, spend: 0, lastSeen: 1000 });

  const courtier = await get<UserDetail>(`/api/users/${COURTIER}`);
  expect(courtier.spend).toBe(1.5); // worked out for this user alone
  expect((await get<UserDetail>(`/api/users/${MONARCH}`)).spend).toBeCloseTo(0.4);
  expect(courtier.messages.map((m) => m.text)).toEqual(["@herald count the sheep"]);
  expect(courtier.recentDecrees.map((d) => [d.id, d.cost])).toEqual([[ids.courtierDecree, 1]]);
  expect(courtier.tasks.map((t) => [t.id, t.running])).toEqual([[ids.courtierTask, true]]);
  expect((await call(`/api/users/${"5".repeat(18)}`)).status).toBe(404);
});

test("the inbox filters by user, kind and handling, and checks its query", async () => {
  expect((await get<InboxResponse>("/api/inbox")).map((m) => m.user_id)).toEqual([COURTIER, STRANGER]);
  expect((await get<InboxResponse>("/api/inbox?isDm=true")).map((m) => m.user_id)).toEqual([STRANGER]);
  expect((await get<InboxResponse>(`/api/inbox?handledAs=decree&userId=${COURTIER}`)).map((m) => m.command_id)).toEqual([
    ids.courtierDecree,
  ]);
  expect((await get<InboxResponse>("/api/inbox?before=2000&limit=1")).map((m) => m.at)).toEqual([1000]);

  for (const bad of ["limit=0", "limit=201", "limit=ten", "isDm=yes", "handledAs=shouted", "before=-1"]) {
    const { status, data } = await call<{ error: string; issues: { path: string[] }[] }>(`/api/inbox?${bad}`);
    expect([bad, status, data.error]).toEqual([bad, 400, "The query isn't valid."]);
    expect(data.issues[0]!.path).toEqual([bad.split("=")[0]!]);
  }
  expect((await call("/api/usage?from=5&to=1")).status).toBe(400);
  expect((await call("/api/usage?to=1")).status).toBe(400); // before the default start, 30 days ago
});

test("a decree's page has its code, cost, the tasks it started and the message that gave it", async () => {
  const detail = await get<DecreeDetail>(`/api/decrees/${ids.courtierDecree}`);
  expect(detail).toMatchObject({ id: ids.courtierDecree, text: "count the sheep", cost: 1, message: { text: "@herald count the sheep" } });
  expect(detail.code).toEqual([{ tool: "create_task", description: "sheep counter", code: "task.on('x', () => {})" }]);
  expect(detail.tasks.map((t) => t.id)).toEqual([ids.courtierTask]);
  expect((await call("/api/decrees/9999")).status).toBe(404);

  const page = await get<DecreeSummary[]>(`/api/decrees?before=${ids.oldDecree}&limit=1`);
  expect(page.map((d) => d.id)).toEqual([ids.courtierDecree]);
  expect("code" in page[0]!).toBe(false);
});

test("the tasks list marks which tasks are running; a task's page has its code and parsed state", async () => {
  const tasks = await get<TaskSummary[]>("/api/tasks");
  expect(tasks.map((t) => [t.id, t.running, t.failures])).toEqual([
    [ids.courtierTask, true, 0],
    ["tmona", false, null],
  ]);
  store.saveTaskState("tmona", { rung: 3 });
  expect(await get<TaskDetail>("/api/tasks/tmona")).toMatchObject({ id: "tmona", code: "", state: { rung: 3 }, running: false });
  expect((await call("/api/tasks/tnope")).status).toBe(404);
});

test("a running task counts as failing only while its latest run failed", async () => {
  const { id } = await herald.tasks.create({
    description: "flaky",
    code: `task.on("messageCreate", (m) => { if (m.fail) throw new Error("flake"); });`,
    commandId: null,
    ctx: {} as any,
  });
  const failing = async () => (await get<OverviewResponse>("/api/overview")).failingTasks;
  const run = async (fail: boolean) => {
    const ran = nextEvent("task.run", (e) => e.id === id);
    client.emit("messageCreate", { author: { id: STRANGER }, fail });
    await ran;
  };
  await run(true);
  expect(await failing()).toBe(1);
  await run(false); // recovered, though the row still holds the last error
  expect(store.getTask(id)!.last_error).toContain("flake");
  expect(await failing()).toBe(0);
  herald.tasks.cancel(id);
});

test("orders are listed without their code, and each one's page has it", async () => {
  store.saveOrder({ name: "wave", description: "wave back", code: "return 1;", ownerId: COURTIER });
  expect(await get<OrderSummary[]>("/api/orders")).toEqual([
    { name: "wave", description: "wave back", created_at: expect.any(Number), uses: 0, last_used_at: null, owner_id: COURTIER },
  ]);
  expect(await get<OrderDetail>("/api/orders/wave")).toMatchObject({ name: "wave", code: "return 1;" });
  expect((await call("/api/orders/nope")).status).toBe(404);
  expect((await get<UserDetail>(`/api/users/${COURTIER}`)).orders.map((o) => o.name)).toEqual(["wave"]);
});

test("the court can be changed, but not to include or exclude the monarch; dismissal cancels the courtier's tasks", async () => {
  expect((await call(`/api/users/${MONARCH}/court`, { method: "POST", body: { name: "Queen" } })).status).toBe(400);
  expect((await call(`/api/users/${MONARCH}/court`, { method: "DELETE" })).status).toBe(400);
  expect((await call("/api/users/zed/court", { method: "POST", body: { name: "Zed" } })).status).toBe(400);

  expect(await call<CourtChange>(`/api/users/${STRANGER}/court`, { method: "POST", body: { name: "Zed" } })).toEqual({
    status: 200,
    data: { inCourt: true, changed: true },
  });
  expect(await call<CourtChange>(`/api/users/${STRANGER}/court`, { method: "POST", body: { name: "Zed the Bold" } })).toEqual({
    status: 200,
    data: { inCourt: true, changed: false },
  });
  expect(store.getCourtier(STRANGER)?.name).toBe("Zed the Bold");

  expect(await call<CourtChange>(`/api/users/${COURTIER}/court`, { method: "DELETE" })).toEqual({
    status: 200,
    data: { inCourt: false, changed: true, cancelledTasks: 1 },
  });
  expect(store.getTask(ids.courtierTask)!.status).toBe("cancelled");
  expect((await call(`/api/users/${COURTIER}/court`, { method: "DELETE" })).status).toBe(404);
  // A cancelled task is listed as ended rather than dropped.
  const listed = (await get<TaskSummary[]>("/api/tasks")).find((t) => t.id === ids.courtierTask);
  expect(listed).toMatchObject({ status: "cancelled", running: false });
});

test("channels are blocked by name or id and unblocked by id", async () => {
  expect(await call("/api/channels/blocked", { method: "POST", body: { channel: "#general" } })).toEqual({
    status: 200,
    data: { ...general, changed: true },
  });
  expect(await call("/api/channels/blocked", { method: "POST", body: { channel: general.id } })).toEqual({
    status: 200,
    data: { ...general, changed: false },
  });
  expect((await call("/api/channels/blocked", { method: "POST", body: { channel: "#nowhere" } })).status).toBe(400);
  expect((await get<{ channel_id: string }[]>("/api/channels/blocked")).map((c) => c.channel_id)).toEqual([general.id]);
  expect(await call(`/api/channels/blocked/${general.id}`, { method: "DELETE" })).toEqual({
    status: 200,
    data: { ...general, changed: true },
  });
  expect(store.blockedChannels()).toEqual([]);
});

test("the overview sums spend and counts today's decrees and tasks", async () => {
  const overview = await get<OverviewResponse>("/api/overview");
  expect(overview.health).toMatchObject({ ready: true, pingMs: 42, guilds: 1 });
  expect(overview.spend.allTime.cost).toBeCloseTo(1.9);
  expect(overview).toMatchObject({ decreesToday: 3, failingTasks: 0 });
  expect(Array.isArray(overview.spendByDay)).toBe(true);
  expect(Array.isArray(await get("/api/logs"))).toBe(true);
});

test("the last n days are counted in calendar days from local midnight", () => {
  expect(lastDays(3, new Date(2026, 2, 9, 12)).from).toBe(+new Date(2026, 2, 7)); // across the US spring-forward
  expect(lastDays(1, new Date(2026, 10, 2, 0, 30)).from).toBe(+new Date(2026, 10, 2));
});
