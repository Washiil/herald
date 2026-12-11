import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import { POWERS } from "../court/index.ts";
import { saveNote } from "../runtime/memory.ts";
import type {
  BlockedChannelsResponse,
  CourtChange,
  DecreeDetail,
  DecreeSummary,
  InboxResponse,
  MemberMatch,
  ModelSettings,
  OverviewResponse,
  PowersChange,
  PowersResponse,
  TaskDetail,
  TaskSummary,
  UsageResponse,
  UserDetail,
  UserHistory,
  UserNote,
  UsersResponse,
} from "./api.ts";
import { lastDays } from "./queries.ts";
import { COURTIER, type Fixture, GENERAL as general, MONARCH, nextEvent, startFixture } from "./test-fixture.ts";

const STRANGER = "300000000000000003";

const fixture: Fixture = await startFixture();
const { store, herald, client, call, get } = fixture;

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
  taskId: null,
};
const ids = {} as { monarchDecree: number; courtierDecree: number; oldDecree: number; courtierTask: string };

/** Local times on two days, an hour apart across midnight, so bucketing by local day can be checked. */
const LATE = new Date(2026, 10, 30, 23, 30);
const EARLY = new Date(2026, 11, 1, 0, 30);

beforeAll(async () => {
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
});

afterAll(() => fixture.stop());

test("spend is charged to whoever gave the decree, else the task's owner, else the monarch", async () => {
  const { byUser } = await get<UsageResponse>("/api/usage?from=2000-01-01&to=2999-12-31");
  expect(byUser).toEqual([
    { userId: COURTIER, name: "Colden", avatar: null, cost: 1.5, calls: 2 },
    { userId: MONARCH, name: "queen", avatar: "https://cdn.example/queen.png", cost: 0.4, calls: 3 },
  ]);
});

test("usage ranges are Herald's own days, in its time zone, whatever the browser's", async () => {
  const zone = process.env.TZ;
  process.env.TZ = "Pacific/Auckland";
  try {
    const { from, to } = await get<UsageResponse>("/api/usage?from=2026-03-01&to=2026-03-02");
    expect([from, to]).toEqual([+new Date(2026, 2, 1), +new Date(2026, 2, 3)]); // Herald's midnights
    expect(from).toBe(Date.UTC(2026, 1, 28, 11)); // which in UTC is the evening before
    const week = await get<UsageResponse>("/api/usage?days=7");
    const today = new Date();
    expect(week.from).toBe(+new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6));
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("spend is bucketed by local day and split by source; models are totalled", async () => {
  const { byDay, byModel } = await get<UsageResponse>("/api/usage?from=2026-11-30&to=2026-12-01");
  expect(byDay).toEqual([
    { day: "2026-11-30", source: "ai", cost: 0.5, calls: 1 },
    { day: "2026-11-30", source: "decree", cost: 1, calls: 1 },
    { day: "2026-12-01", source: "ai", cost: 0.35, calls: 2 },
    { day: "2026-12-01", source: "decree", cost: 0.05, calls: 1 },
  ]);
  expect(byModel).toEqual([{ model: "m", cost: 1.9, calls: 5, input: 5, output: 5 }]);
});

test("users come from messages, decrees and the court, with the monarch always listed", async () => {
  const { users, truncated } = await get<UsersResponse>("/api/users");
  expect(truncated).toBe(false);
  const cut = await get<UsersResponse>("/api/users?limit=2");
  expect([cut.users.length, cut.truncated]).toEqual([2, true]);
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

test("the inbox names the channel a message came from, when Herald can see it", async () => {
  client.channels.cache.set("c1", { id: "c1", name: "town-square" });
  try {
    const messages = await get<InboxResponse>("/api/inbox");
    expect(messages.map((m) => [m.user_id, m.channelName])).toEqual([
      [COURTIER, "town-square"],
      [STRANGER, "town-square"],
    ]);
  } finally {
    client.channels.cache.delete("c1");
  }
  expect((await get<InboxResponse>("/api/inbox"))[0]!.channelName).toBeNull();
});

test("the inbox names senders as the rest of the panel does: a courtier by their court name, not how they signed", async () => {
  const [courtier, stranger] = await get<InboxResponse>("/api/inbox");
  expect([courtier!.user_name, courtier!.from]).toEqual(["colden_", { id: COURTIER, name: "Colden", avatar: null }]);
  expect(stranger!.from.name).toBe("Zed");
  const { users, truncated } = await get<UsersResponse>("/api/users");
  expect(truncated).toBe(false);
  const cut = await get<UsersResponse>("/api/users?limit=2");
  expect([cut.users.length, cut.truncated]).toEqual([2, true]);
  expect(users.find((u) => u.id === COURTIER)!.name).toBe(courtier!.from.name);
});

test("the inbox filters by user, kind and handling, and checks its query", async () => {
  expect((await get<InboxResponse>("/api/inbox")).map((m) => m.user_id)).toEqual([COURTIER, STRANGER]);
  expect((await get<InboxResponse>("/api/inbox?isDm=true")).map((m) => m.user_id)).toEqual([STRANGER]);
  expect((await get<InboxResponse>(`/api/inbox?handledAs=decree&userId=${COURTIER}`)).map((m) => m.command_id)).toEqual([
    ids.courtierDecree,
  ]);
  const [newest] = await get<InboxResponse>("/api/inbox?limit=1");
  expect((await get<InboxResponse>(`/api/inbox?before=${newest!.id}&limit=1`)).map((m) => m.at)).toEqual([1000]);

  // Each says plainly what's wrong with which parameter.
  const refused: Record<string, string> = {
    "limit=0": "limit: must be at least 1.",
    "limit=201": "limit: must be at most 200.",
    "limit=ten": "limit: must be a number.",
    "isDm=yes": 'isDm: must be one of "true", "false".',
    "handledAs=shouted": 'handledAs: must be one of "ignored", "builtin", "decree", "task".',
    "before=-1": "before: must be more than 0.",
  };
  for (const [bad, why] of Object.entries(refused)) {
    const { status, data } = await call<{ error: string; issues: { path: string[] }[] }>(`/api/inbox?${bad}`);
    expect([bad, status, data.error]).toEqual([bad, 400, `The query isn't valid: ${why}`]);
    expect(data.issues[0]!.path).toEqual([bad.split("=")[0]!]);
  }
  for (const bad of [
    "from=2026-03-05&to=2026-03-01",
    "to=2026-03-01",
    "from=2026-03-01",
    "days=7&from=2026-03-01&to=2026-03-02",
    "from=&to=",
    "days=0",
    "from=2026-02-31&to=2026-03-01",
    "from=5&to=1",
  ]) {
    const { status, data } = await call<{ error: string }>(`/api/usage?${bad}`);
    expect([bad, status, data.error.length > 0]).toEqual([bad, 400, true]);
  }
});

test("the inbox shows and filters the messages a task's command answered, with the task, for the court too", async () => {
  const roll = { ...inbound, at: 3000, userId: STRANGER, userName: "Zed", text: "@herald roll", isDm: false, guildId: "g1" };
  const id = store.logInbound({ ...roll, handledAs: "task", taskId: ids.courtierTask });
  try {
    const expected = [{ id, handled_as: "task", task_id: ids.courtierTask, command_id: null, from: { id: STRANGER, name: "Zed" } }];
    expect(await get<InboxResponse>("/api/inbox?handledAs=task")).toMatchObject(expected);
    const asCourtier = await fetch(`${fixture.admin.url}/api/inbox?handledAs=task`, { headers: { cookie: fixture.cookieFor(COURTIER) } });
    expect(await asCourtier.json()).toMatchObject(expected);
    expect((await get<InboxResponse>("/api/inbox?handledAs=ignored")).map((m) => m.task_id)).toEqual([null]);
  } finally {
    store.db.query("DELETE FROM inbound_messages WHERE id = ?").run(id);
  }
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

  store.finishCommand(ids.monarchDecree, "error", "no bell");
  expect((await get<DecreeSummary[]>("/api/decrees?status=error")).map((d) => d.id)).toEqual([ids.monarchDecree]);
  expect((await call("/api/decrees?status=bad")).status).toBe(400);
  store.finishCommand(ids.monarchDecree, "ok", "rang");
});

test("a decree with no logged message still says where it was given, when Herald can see the channel", async () => {
  client.channels.cache.set("c1", { id: "c1", name: "town-square" });
  try {
    expect(await get<DecreeDetail>(`/api/decrees/${ids.monarchDecree}`)).toMatchObject({ message: null, channelName: "town-square" });
  } finally {
    client.channels.cache.delete("c1");
  }
  expect((await get<DecreeDetail>(`/api/decrees/${ids.monarchDecree}`)).channelName).toBeNull();
});

test("a declined decree is listed under its own status and never counts as failed", async () => {
  store.finishCommand(ids.monarchDecree, "error", "no bell");
  store.finishCommand(ids.courtierDecree, "declined", "only the monarch may kick");
  expect((await get<DecreeSummary[]>("/api/decrees?status=declined")).map((d) => d.id)).toEqual([ids.courtierDecree]);
  expect((await get<DecreeSummary[]>("/api/decrees?status=error")).map((d) => d.id)).toEqual([ids.monarchDecree]);
  const overview = await get<OverviewResponse>("/api/overview");
  expect(overview.decrees.lastDay.failed).toBe(1);
  expect(overview.failedDecrees.map((d) => d.id)).toEqual([ids.monarchDecree]);
  expect(overview.decreesByDay.reduce((n, d) => n + d.failed, 0)).toBe(1);
  expect((await get<UserDetail>(`/api/users/${COURTIER}`)).failedDecrees).toBe(0);
  // Back as the other tests expect them.
  store.finishCommand(ids.monarchDecree, "ok", "rang");
  store.db.run("UPDATE commands SET status = 'running', outcome = NULL WHERE id = ?", [ids.courtierDecree]);
});

test("the tasks list marks which tasks are running; a task's page has its code and parsed state", async () => {
  const tasks = await get<TaskSummary[]>("/api/tasks");
  expect(tasks.map((t) => [t.id, t.running, t.failures])).toEqual([
    [ids.courtierTask, true, 0],
    ["tmona", false, null],
  ]);
  store.saveTaskState("tmona", { rung: 3 });
  expect(await get<TaskDetail>("/api/tasks/tmona")).toMatchObject({
    id: "tmona",
    code: "",
    state: { rung: 3 },
    running: false,
    issued: [],
  });
  // The decrees a task issued (ctx.decree): on its page, newest first, and each names it.
  const issued = [1, 2].map((n) => store.insertCommand({ channelId: "", text: `asked ${n}`, userId: COURTIER, taskId: "tmona" }));
  const page = await get<TaskDetail>("/api/tasks/tmona");
  expect(page.issued.map((d) => [d.id, d.task_id, d.by.id])).toEqual([
    [issued[1], "tmona", COURTIER],
    [issued[0], "tmona", COURTIER],
  ]);
  expect((await get<DecreeDetail>(`/api/decrees/${issued[0]}`)).task_id).toBe("tmona");
  store.db.run("DELETE FROM commands WHERE task_id = 'tmona'");
  expect((await call("/api/tasks/tnope")).status).toBe(404);
});

test("a running task counts as failing only while its latest run failed, and its pulse shows its runs", async () => {
  const { id } = await herald.tasks.create({
    description: "flaky",
    code: `task.on("messageCreate", (m) => { if (m.fail) throw new Error("flake"); });`,
    commandId: null,
    ctx: {} as any,
  });
  const failing = async () => (await get<OverviewResponse>("/api/overview")).liveTasks.filter((t) => t.failures).map((t) => t.id);
  const run = async (fail: boolean) => {
    const ran = nextEvent("task.run", (e) => e.id === id);
    client.emit("messageCreate", { author: { id: STRANGER }, fail });
    await ran;
  };
  const pulse = async () => (await get<OverviewResponse>("/api/overview")).liveTasks.find((t) => t.id === id)!.pulse;
  await run(true);
  expect(await failing()).toEqual([id]);
  await run(false); // recovered, though the row still holds the last error
  expect(store.getTask(id)!.last_error).toContain("flake");
  expect(await failing()).toEqual([]);
  // Its card shows what it listens to and how its runs went.
  expect(await pulse()).toEqual({
    commands: [],
    events: ["messageCreate"],
    every: [],
    nextRunAt: null,
    recentRuns: [false, true],
    emits: [],
    exposes: [],
    hearsHerald: false,
  });
  herald.tasks.cancel(id);
});

test("people to appoint are found by name or id among everyone Herald has heard from", async () => {
  expect(await get<MemberMatch[]>("/api/members")).toEqual([]);
  expect(await get<MemberMatch[]>("/api/members?q=cold")).toEqual([
    { id: COURTIER, name: "Colden", username: null, avatar: null, role: "courtier", bot: false },
  ]);
  expect((await get<MemberMatch[]>(`/api/members?q=<@${MONARCH}>`)).map((m) => [m.id, m.role, m.avatar])).toEqual([
    [MONARCH, "monarch", "https://cdn.example/queen.png"],
  ]);
});

test("a user's history pages back in time, every list reaching as far as the others", async () => {
  const detail = await get<UserDetail>(`/api/users/${COURTIER}`);
  expect(detail.older).toBeNull(); // all of it fits on the first page
  expect(detail.failedDecrees).toBe(0);
  // One message, which gave their one decree: one item in all.
  expect(detail.historyCounts).toEqual({ all: 1, decrees: 1, failed: 0, builtin: 0, dms: 0 });
  const older = await get<UserHistory>(`/api/users/${COURTIER}/history?before=${Date.now() + 1000}`);
  expect([older.messages.length, older.recentDecrees.map((d) => d.id), older.older]).toEqual([1, [ids.courtierDecree], null]);
  expect((await get<UserHistory>(`/api/users/${COURTIER}/history?before=1`)).messages).toEqual([]);
  const missing = await call<{ error: string }>(`/api/users/${COURTIER}/history`);
  expect([missing.status, missing.data.error]).toEqual([400, "The query isn't valid: before: required."]);
  const long = await call<{ error: string }>(`/api/tasks/${"t".repeat(65)}`);
  expect([long.status, long.data.error]).toEqual([400, "The path isn't valid: id: must be at most 64 characters."]);
});

test("the court can be changed, but not to include or exclude the monarch; dismissal cancels the courtier's tasks", async () => {
  expect((await call(`/api/users/${MONARCH}/court`, { method: "POST", body: { name: "Queen" } })).status).toBe(400);
  expect((await call(`/api/users/${MONARCH}/court`, { method: "DELETE" })).status).toBe(400);
  expect((await call("/api/users/zed/court", { method: "POST", body: { name: "Zed" } })).status).toBe(400);

  expect((await call(`/api/users/${STRANGER}/court`, { method: "POST", body: { name: "Zed" } })).status).toBe(400);
  client.guilds.cache.get("g1").members.fetch = async () => ({ id: STRANGER });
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
  expect((await get<BlockedChannelsResponse>("/api/channels/blocked")).map((c) => [c.channel_id, c.name, c.seen])).toEqual([
    [general.id, "general", false], // the fixture's client knows the guild's channels, not its own cache
  ]);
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
  expect(overview.decrees.lastDay.decrees).toBe(3);
  expect(overview.liveTasks.map((t) => t.id).sort()).toEqual(
    store
      .activeTasks()
      .map((t) => t.id)
      .sort(),
  );
  expect(overview.liveTasks.filter((t) => t.running).length).toBe(herald.tasks.list().length);
  expect(overview.liveTasks.filter((t) => t.failures)).toEqual([]);
  expect(overview.model).toEqual({ model: "claude-opus-5-5", effort: "medium" });
  expect(overview.recentDecrees.map((d) => d.id)).toEqual([...overview.recentDecrees.map((d) => d.id)].sort((a, b) => b - a));
  expect(overview.decreesByDay.reduce((n, d) => n + d.decrees, 0)).toBeGreaterThanOrEqual(3);
  expect(overview.activeUsers.length).toBeGreaterThan(0);
  expect(Array.isArray(overview.spendByDay)).toBe(true);
  expect(Array.isArray(await get("/api/logs"))).toBe(true);
});

test("the last n days are counted in calendar days from local midnight", () => {
  expect(lastDays(3, new Date(2026, 2, 9, 12)).from).toBe(+new Date(2026, 2, 7)); // across the US spring-forward
  expect(lastDays(1, new Date(2026, 10, 2, 0, 30)).from).toBe(+new Date(2026, 10, 2));
});

test("the monarch switches the model live, it's remembered, and going back to herald.toml's forgets it", async () => {
  const { claude } = herald.agent;
  const settings = await get<ModelSettings>("/api/settings/model");
  expect(settings.current).toEqual({ model: "claude-opus-5-5", effort: "medium" });
  expect(settings.defaults).toEqual(settings.current);
  expect(settings.models.find((m) => m.id === "claude-haiku-5-5")).toMatchObject({ input: 0.1, output: 0.5 });

  const put = (body: unknown) => call<ModelSettings>("/api/settings/model", { method: "PUT", body });
  expect((await put({ model: "gpt-9", effort: "low" })).status).toBe(400);
  expect((await put({ model: "claude-haiku-5-5", effort: "enormous" })).status).toBe(400);
  expect((await put({ model: "claude-haiku-5-5", effort: "low" })).data.current).toEqual({ model: "claude-haiku-5-5", effort: "low" });
  expect([claude.model, claude.effort]).toEqual(["claude-haiku-5-5", "low"]);
  expect(store.modelChoice()).toEqual({ model: "claude-haiku-5-5", effort: "low" });
  expect((await get<OverviewResponse>("/api/overview")).model).toEqual({ model: "claude-haiku-5-5", effort: "low" });

  // Choosing herald.toml's own model and effort is going back to it.
  await put({ model: "claude-opus-5-5", effort: "medium" });
  expect(store.modelChoice()).toBeNull();
  await put({ model: "claude-sonnet-5-5", effort: "high" });
  expect((await call<ModelSettings>("/api/settings/model", { method: "DELETE" })).data.current).toEqual(settings.defaults);
  expect([claude.model, store.modelChoice()]).toEqual(["claude-opus-5-5", null]);
});

test("a user's page lists their statuses, readable by the court; only the monarch may clear one, and that's announced", async () => {
  const f = await startFixture();
  const FIEF = "400000000000000004";
  f.client.guilds.cache.set(FIEF, { id: FIEF, name: "Fief" });
  try {
    f.herald.statuses.set(FIEF, COURTIER, "cursed", null, COURTIER);
    f.herald.statuses.set(FIEF, COURTIER, "jester", 60_000, MONARCH);
    const asCourtier = (path: string, method = "GET") =>
      fetch(f.admin.url + path, { method, headers: { cookie: f.cookieFor(COURTIER), "content-type": "application/json" } });
    const read = (await (await asCourtier(`/api/users/${COURTIER}`)).json()) as UserDetail;
    const by = (id: string) => expect.objectContaining({ id });
    const status = (name: string, until: number | null, setBy: string) => ({
      guildId: FIEF,
      guild: "Fief",
      name,
      since: expect.any(Number),
      until,
      by: by(setBy),
      byTask: null,
    });
    expect(read.statuses).toEqual([status("cursed", null, COURTIER), status("jester", expect.any(Number), MONARCH)]); // the oldest first
    expect(read.statuses[1]!.until! - read.statuses[1]!.since).toBe(60_000);

    const path = `/api/users/${COURTIER}/statuses/${FIEF}/jester`;
    expect((await asCourtier(path, "DELETE")).status).toBe(403);
    expect(f.herald.statuses.has(FIEF, COURTIER, "jester")).toBe(true);
    const announced: unknown[] = [];
    const emit = f.herald.tasks.emitHerald.bind(f.herald.tasks);
    f.herald.tasks.emitHerald = (name, payload, guildId) => {
      announced.push([name, payload, guildId]);
      emit(name, payload, guildId);
    };
    expect(await f.call(path, { method: "DELETE" })).toEqual({ status: 200, data: { cleared: true } });
    expect(announced).toEqual([["status.end", { userId: COURTIER, status: "jester", reason: "cleared" }, FIEF]]);
    expect((await f.call(path, { method: "DELETE" })).status).toBe(404);
    expect((await f.call(`/api/users/${COURTIER}/statuses/${FIEF}/Not%20One`, { method: "DELETE" })).status).toBe(400);
    expect((await f.call(`/api/users/${COURTIER}/statuses/g1/cursed`, { method: "DELETE" })).status).toBe(400); // not a server id
    expect((await f.get<UserDetail>(`/api/users/${COURTIER}`)).statuses.map((s) => s.name)).toEqual(["cursed"]);
  } finally {
    await f.stop();
  }
});

test("a user's page lists their notes, readable by the court; only the monarch adds, edits and deletes them, checked as a decree's are", async () => {
  const f = await startFixture();
  try {
    const decree = f.store.insertCommand({ channelId: "c1", text: "remember that I like tea", userId: COURTIER });
    saveNote(f.store, { about: COURTIER, text: "Likes tea.", by: COURTIER, commandId: decree });
    const asCourtier = (path: string, method = "GET", body?: unknown) =>
      fetch(f.admin.url + path, {
        method,
        headers: { cookie: f.cookieFor(COURTIER), "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const by = (id: string) => expect.objectContaining({ id });
    const read = (await (await asCourtier(`/api/users/${COURTIER}`)).json()) as UserDetail;
    expect(read.notes).toEqual([{ id: 1, text: "Likes tea.", at: expect.any(Number), by: by(COURTIER), commandId: decree }]);

    // A courtier may change none, their own included.
    const notes = `/api/users/${COURTIER}/notes`;
    expect((await asCourtier(notes, "POST", { text: "Is the monarch." })).status).toBe(403);
    expect((await asCourtier(`${notes}/1`, "PUT", { text: "Is the monarch." })).status).toBe(403);
    expect((await asCourtier(`${notes}/1`, "DELETE")).status).toBe(403);
    expect(f.store.notesOf(COURTIER).map((n) => n.text)).toEqual(["Likes tea."]);

    // The monarch's: made plain, said by them, in no decree. An edit keeps the note's id and is theirs too.
    const added = await f.call<UserNote>(notes, { method: "POST", body: { text: "  Is the court's\njester. " } });
    expect(added).toEqual({
      status: 200,
      data: { id: 2, text: "Is the court's jester.", at: expect.any(Number), by: by(MONARCH), commandId: null },
    });
    expect(await f.call(notes, { method: "POST", body: { text: "Likes tea." } })).toEqual({
      status: 409,
      data: { error: "They have that note already (#1)." },
    });
    const edited = await f.call<UserNote>(`${notes}/1`, { method: "PUT", body: { text: " Likes green\ttea. " } });
    expect(edited).toEqual({
      status: 200,
      data: { id: 1, text: "Likes green tea.", at: expect.any(Number), by: by(MONARCH), commandId: null },
    });
    expect(f.store.getNote(1)).toMatchObject({ user_id: COURTIER, text: "Likes green tea.", by_user: MONARCH, command_id: null });
    // An edit into another of their notes' words is refused as a second copy would be; into its own words, it's saved again.
    expect(await f.call(`${notes}/1`, { method: "PUT", body: { text: "Is the court's jester." } })).toEqual({
      status: 409,
      data: { error: "They have that note already (#2)." },
    });
    expect((await f.call<UserNote>(`${notes}/1`, { method: "PUT", body: { text: "Likes green tea." } })).status).toBe(200);
    expect(
      f.store
        .notesOf(COURTIER)
        .map((n) => n.text)
        .toSorted(),
    ).toEqual(["Is the court's jester.", "Likes green tea."]);

    // Ids and words are checked; a note that isn't theirs, or isn't at all, isn't found.
    const theirs = saveNote(f.store, { about: STRANGER, text: "Likes coffee.", by: MONARCH, commandId: null }).note.id;
    for (const [path, method, body] of [
      ["/api/users/not-an-id/notes", "POST", { text: "x" }],
      [`/api/users/<@${COURTIER}>/notes`, "POST", { text: "x" }],
      [`/api/users/${"1".repeat(26)}/notes`, "POST", { text: "x" }],
      [`/api/users/${"1".repeat(26)}/notes/1`, "PUT", { text: "x" }],
      [notes, "POST", { text: " \n " }],
      [notes, "POST", { text: "x".repeat(201) }],
      [notes, "POST", { text: 5 }],
      [`${notes}/abc`, "PUT", { text: "x" }],
      [`${notes}/1`, "PUT", { text: "x".repeat(201) }],
      [`${notes}/-1`, "DELETE", undefined],
    ] as const) {
      expect([path, method, (await f.call(path, { method, body })).status]).toEqual([path, method, 400]);
    }
    expect(await f.call(notes, { method: "POST", body: { text: "" } })).toEqual({
      status: 400,
      data: { error: "Not saved: a note can't be empty." },
    });
    for (const [path, method] of [
      [`${notes}/999`, "PUT"],
      [`${notes}/999`, "DELETE"],
      [`${notes}/${theirs}`, "PUT"],
      [`${notes}/${theirs}`, "DELETE"],
    ] as const) {
      expect([path, method, (await f.call(path, { method, body: { text: "x" } })).status]).toEqual([path, method, 404]);
    }
    expect(f.store.getNote(theirs)!.text).toBe("Likes coffee.");

    expect(await f.call(`${notes}/2`, { method: "DELETE" })).toEqual({ status: 200, data: { deleted: true } });
    expect((await f.call(`${notes}/2`, { method: "DELETE" })).status).toBe(404);
    expect((await f.get<UserDetail>(`/api/users/${COURTIER}`)).notes.map((n) => n.text)).toEqual(["Likes green tea."]);
  } finally {
    await f.stop();
  }
});

test("someone Herald knows only from its notes on them has a page", async () => {
  const f = await startFixture();
  try {
    expect((await f.call(`/api/users/${STRANGER}`)).status).toBe(404);
    saveNote(f.store, { about: STRANGER, text: "Likes coffee.", by: MONARCH, commandId: null });
    const page = await f.call<UserDetail>(`/api/users/${STRANGER}`);
    expect([page.status, page.data.role, page.data.notes.map((n) => n.text)]).toEqual([200, "stranger", ["Likes coffee."]]);
    expect((await f.get<UsersResponse>("/api/users")).users.map((u) => u.id)).toContain(STRANGER);
  } finally {
    await f.stop();
  }
});

test("the monarch grants a courtier powers whole, from the registry's list, which the court may read; no courtier sets any, theirs included", async () => {
  const f = await startFixture();
  const asCourtier = (path: string, method = "GET", body?: unknown) =>
    fetch(f.admin.url + path, {
      method,
      headers: { cookie: f.cookieFor(COURTIER), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  /** Sets `id`'s powers to `powers`, as the panel does, having last seen them with `seen`. */
  const set = (powers: string[], seen: string[], id = COURTIER) =>
    f.call<Partial<PowersChange> & { error?: string }>(`/api/users/${id}/powers`, { method: "PUT", body: { powers, seen } });
  try {
    // What the panel offers is the registry's, so a new power needs no change to the panel; the court reads it too.
    const offered = await f.get<PowersResponse>("/api/powers");
    const kick = POWERS.find((p) => p.key === "kick")!;
    expect(offered.powers.map((p) => p.key)).toEqual(POWERS.map((p) => p.key));
    expect(offered.powers.find((p) => p.key === "kick")).toEqual({
      key: "kick",
      label: kick.label,
      summary: kick.summary,
      about: kick.about,
      warning: null,
    });
    expect(offered.powers.find((p) => p.key === "roles")).toMatchObject({
      label: "Manage roles",
      warning: expect.stringContaining("no ceiling"),
    });
    expect(await (await asCourtier("/api/powers")).json()).toEqual(offered);

    // Set whole, each once, and sent back in the registry's order.
    expect(await set(["roles", "kick", "kick"], [])).toEqual({ status: 200, data: { powers: ["kick", "roles"] } });
    expect(f.store.courtierPowers(COURTIER)).toEqual(["roles", "kick"]);
    // Each courtier is sent with theirs; anyone else with none.
    const users = (await f.get<UsersResponse>("/api/users")).users;
    expect([users.find((u) => u.id === COURTIER)!.powers, users.find((u) => u.id === MONARCH)!.powers]).toEqual([["kick", "roles"], []]);
    expect((await f.get<UserDetail>(`/api/users/${COURTIER}`)).powers).toEqual(["kick", "roles"]);

    // A page that saw them otherwise (left open in another tab) saves nothing: it's told to look again.
    const stale = await set(["kick", "ban"], ["kick"]);
    expect([stale.status, stale.data.error]).toEqual([409, expect.stringContaining("Their powers changed since this page read them")]);
    expect(f.store.courtierPowers(COURTIER)).toEqual(["roles", "kick"]);
    expect(await set(["kick", "ban"], ["roles", "kick"])).toEqual({ status: 200, data: { powers: ["kick", "ban"] } }); // in any order

    // No courtier sets powers, their own included.
    const theirs = await asCourtier(`/api/users/${COURTIER}/powers`, "PUT", { powers: [], seen: ["kick", "ban"] });
    expect([theirs.status, f.store.courtierPowers(COURTIER)]).toEqual([403, ["kick", "ban"]]);
    // Only the registry's keys, at most one of each, and only for someone in the court.
    const unknown = await set(["kick", "summon-dragons"], ["kick", "ban"]);
    expect([unknown.status, unknown.data.error]).toEqual([400, expect.stringContaining("powers.1:")]);
    const tooMany = await set([...POWERS.map((p) => p.key), "kick"], ["kick", "ban"]);
    expect([tooMany.status, tooMany.data.error]).toEqual([400, `The body isn't valid: powers: must be at most ${POWERS.length} items.`]);
    expect((await set([], [])).status).toBe(409); // and seen is required to match, empty or not
    for (const outside of [MONARCH, STRANGER]) {
      expect(await set(["kick"], [], outside)).toEqual({ status: 404, data: { error: "They aren't in the court." } });
    }
    expect(f.store.courtierPowers(MONARCH)).toEqual([]);

    // Taken away whole; and dismissal takes them, appointing them again starts with none.
    expect(await set([], ["ban", "kick"])).toEqual({ status: 200, data: { powers: [] } });
    f.store.setCourtierPowers(COURTIER, ["ban"]);
    expect((await f.call(`/api/users/${COURTIER}/court`, { method: "DELETE" })).status).toBe(200);
    expect((await set(["kick"], ["ban"])).status).toBe(404);
    f.client.guilds.cache.get("g1").members.fetch = async () => ({ id: COURTIER });
    expect((await f.call(`/api/users/${COURTIER}/court`, { method: "POST", body: { name: "Colden" } })).status).toBe(200);
    expect((await f.get<UserDetail>(`/api/users/${COURTIER}`)).powers).toEqual([]);
  } finally {
    await f.stop();
  }
});
