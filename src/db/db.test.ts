import { expect, test } from "bun:test";
import { bus } from "../util/events.ts";
import { migrate, openDb, Store } from "./index.ts";
import { relabelGuessedOutcomes } from "./migrations.ts";

test("migrations apply once and are idempotent", () => {
  const db = openDb(":memory:");
  migrate(db); // second run is a no-op
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  expect(user_version).toBeGreaterThanOrEqual(2);
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  expect(tables).toEqual(expect.arrayContaining(["tasks", "commands", "kv", "usage"]));
});

test("decrees whose outcome was read from Claude's words are relabelled: refusals by rule declined, misread successes ok", () => {
  // Each rule matches the outcome's start, but a courtier limit anywhere in it; every match is case-sensitive.
  const store = new Store(openDb(":memory:"));
  const ended = (status: "ok" | "error", outcome: string) => {
    const id = store.insertCommand({ channelId: "c", text: "decree" });
    store.finishCommand(id, status, outcome);
    return id;
  };
  const decrees = {
    classifier: ended("error", "The herald declines this decree (bio)."),
    courtier: ended("error", "only the monarch may kick members."),
    courtierMidway: ended("error", "that timeout came from the monarch's decree, and only the monarch may lift it."),
    courtierCapitalised: ended("error", "Only the monarch may kick members."),
    itself: ended("error", "Herald doesn't discuss itself."),
    host: ended("error", "details of the host stay private."),
    wont: ended("error", "I won't post that."),
    misreadNo: ended("error", "no. The plant task is set up."),
    misreadComma: ended("error", "no, I haven't kicked him yet."),
    nothing: ended("error", "nothing to report. Five new tasks are active."),
    failed: ended("error", "no one named Diego is in the server."),
    capitalised: ended("error", "No. That didn't work."),
    succeeded: ended("ok", "I won't forget: saved."),
  };
  relabelGuessedOutcomes(store.db);
  const statuses = Object.fromEntries(Object.entries(decrees).map(([name, id]) => [name, store.getCommand(id)!.status]));
  expect(statuses).toEqual({
    classifier: "declined",
    courtier: "declined",
    courtierMidway: "declined",
    courtierCapitalised: "error",
    itself: "declined",
    host: "declined",
    wont: "declined",
    misreadNo: "ok",
    misreadComma: "ok",
    nothing: "ok",
    failed: "error",
    capitalised: "error",
    succeeded: "ok",
  });
});

test("kv round-trips JSON values", () => {
  const store = new Store(openDb(":memory:"));
  store.kvSet("scores", { z: 3 });
  expect(store.kvGet<{ z: number }>("scores")).toEqual({ z: 3 });
  store.kvSet("scores", { z: 4 });
  expect(store.kvGet("scores")).toEqual({ z: 4 });
  expect(store.kvKeys()).toEqual(["scores"]);
  store.kvDelete("scores");
  expect(store.kvGet("scores")).toBeUndefined();
});

test("the monarch's model choice persists until forgotten, and a damaged one reads as none", () => {
  const store = new Store(openDb(":memory:"));
  expect(store.modelChoice()).toBeNull();
  store.setModelChoice({ model: "claude-haiku-5-5", effort: "low" });
  expect(store.modelChoice()).toEqual({ model: "claude-haiku-5-5", effort: "low" });
  store.setModelChoice(null);
  expect(store.modelChoice()).toBeNull();
  store.db.run('INSERT INTO herald_state (key, value) VALUES (\'model_choice\', \'{"model":"x","effort":"huge"}\')');
  expect(store.modelChoice()).toBeNull();
});

test("task state and status persist", () => {
  const store = new Store(openDb(":memory:"));
  store.insertTask({ id: "t1", description: "d", code: "c", commandId: null });
  store.saveTaskState("t1", { left: 6 });
  expect(JSON.parse(store.getTask("t1")!.state)).toEqual({ left: 6 });
  expect(store.activeTasks()).toHaveLength(1);
  store.setTaskStatus("t1", "done");
  expect(store.activeTasks()).toHaveLength(0);
});

test("commands record code and outcome; custom tables are listed", () => {
  const store = new Store(openDb(":memory:"));
  const id = store.insertCommand({ channelId: "chan", text: "kick Z" });
  store.appendCommandCode(id, { tool: "run_code", description: "kick", code: "1" });
  store.finishCommand(id, "ok", "Z is gone");
  const row = store.getCommand(id)!;
  expect(JSON.parse(row.code)).toHaveLength(1);
  expect(row.status).toBe("ok");
  store.db.exec("CREATE TABLE x_bro (user TEXT); CREATE TABLE xylophone (a TEXT);");
  expect(store.customTables()).toEqual(["x_bro"]);
});

test("the configured blocked channels are seeded once; blocking and unblocking persist", () => {
  const store = new Store(openDb(":memory:", { orders: [], blockedChannels: ["100000000000000001", "100000000000000002"] }));
  expect([...store.blockedChannelIds()]).toEqual(["100000000000000001", "100000000000000002"]);
  expect(store.blockChannel("42", "staff")).toBe(true);
  expect(store.blockChannel("42", "staff")).toBe(false);
  expect(store.unblockChannel("100000000000000001")).toBe(true);
  migrate(store.db, { orders: [], blockedChannels: ["100000000000000001"] }); // re-running migrations doesn't bring an unblocked default back
  expect(store.blockedChannels().map((r) => [r.channel_id, r.name])).toEqual([
    ["100000000000000002", null],
    ["42", "staff"],
  ]);
});

test("decrees are found by the message that gave them, with the tasks they started", () => {
  const store = new Store(openDb(":memory:"));
  const id = store.insertCommand({ channelId: "chan", text: "ring for Z", userId: "m", messageId: "msg1" });
  store.insertCommand({ channelId: "chan", text: "no message" });
  store.insertTask({ id: "t1", description: "ring", code: "c", commandId: id });
  store.insertTask({ id: "t2", description: "old ring", code: "c", commandId: id });
  store.setTaskStatus("t2", "cancelled");
  expect(store.commandByMessage("msg1")?.id).toBe(id);
  expect(store.commandByMessage("nope")).toBeNull();
  expect(store.activeTasksOf(id).map((t) => t.id)).toEqual(["t1"]);
});

test("decrees and tasks are scoped to a server, and older rows can be given one", () => {
  const store = new Store(openDb(":memory:"));
  const old = store.insertCommand({ channelId: "c1", text: "old" });
  store.insertTask({ id: "t1", description: "old task", code: "c", commandId: old });
  store.insertTask({ id: "t2", description: "orphan task", code: "c", commandId: null });
  store.insertCommand({ channelId: "c2", text: "new", guildId: "g2" });

  expect(store.recentCommands(10, "g2").map((r) => r.text)).toEqual(["new"]);
  expect(store.recentCommands(10).map((r) => r.text)).toEqual(["new", "old"]);
  expect(store.latestCommandGuildId()).toBe("g2");
  expect(store.unscopedCommandChannels()).toEqual(["c1"]);

  store.scopeCommands("c1", "g1");
  store.scopeTasks("home");
  expect(store.getCommand(old)!.guild_id).toBe("g1");
  expect([store.getTask("t1")!.guild_id, store.getTask("t2")!.guild_id]).toEqual(["g1", "home"]);
  expect(store.unscopedCommandChannels()).toEqual([]);
});

test("an order is owned by whoever saved its code last; seeded orders are the monarch's", () => {
  const store = new Store(openDb(":memory:", { orders: [{ name: "summary", description: "d", code: "c" }], blockedChannels: [] }));
  expect(store.getOrder("summary")!.owner_id).toBeNull();
  expect(store.saveOrder({ name: "joke", description: "tell a joke", code: "a", ownerId: "c1" })).toBe(false);
  expect(store.getOrder("joke")!.owner_id).toBe("c1");
  store.markOrderUsed("joke");
  expect(store.saveOrder({ name: "joke", description: "tell a better joke", code: "b" })).toBe(true);
  expect(store.getOrder("joke")).toMatchObject({ code: "b", owner_id: null, uses: 1 });
});

test("inbound messages are listed newest first by any mix of filters, and pruned by age", () => {
  const store = new Store(openDb(":memory:"));
  const message = { userName: "n", guildId: null, channelId: "c", isDm: true, text: "hi", handledAs: "ignored" as const, commandId: null };
  store.logInbound({ ...message, at: 100, userId: "x" });
  store.logInbound({ ...message, at: 200, userId: "x", isDm: false, guildId: "g1", handledAs: "decree", commandId: 7 });
  store.logInbound({ ...message, at: 300, userId: "y" });
  const ats = (q: Parameters<Store["inbound"]>[0]) => store.inbound(q).map((m) => m.at);

  expect(ats({ limit: 10 })).toEqual([300, 200, 100]);
  expect(ats({ limit: 2 })).toEqual([300, 200]);
  expect(ats({ userId: "x", limit: 10 })).toEqual([200, 100]);
  expect(ats({ isDm: true, limit: 10 })).toEqual([300, 100]);
  expect(ats({ isDm: false, handledAs: "decree", limit: 10 })).toEqual([200]);
  expect(ats({ before: 3, limit: 10 })).toEqual([200, 100]); // ids, in the order they were logged
  expect(store.inbound({ handledAs: "decree", limit: 1 })[0]).toMatchObject({ guild_id: "g1", command_id: 7, is_dm: 0 });

  expect(store.pruneMessages(250)).toBe(2);
  expect(ats({ limit: 10 })).toEqual([300]);
});

test("Herald's DMs are listed per recipient, newest first, and pruned by age with the inbox", () => {
  const store = new Store(openDb(":memory:"));
  const dm = { channelId: "c", text: "hi", files: 0 };
  store.logOutboundDm({ ...dm, at: 100, userId: "x" });
  store.logOutboundDm({ ...dm, at: 200, userId: "x", files: 1 });
  store.logOutboundDm({ ...dm, at: 300, userId: "y" });
  store.logInbound({
    at: 100,
    userId: "x",
    userName: "n",
    guildId: null,
    channelId: "c",
    isDm: true,
    text: "yo",
    handledAs: "ignored",
    commandId: null,
  });

  expect(store.outboundDms("x", 10).map((m) => [m.at, m.files])).toEqual([
    [200, 1],
    [100, 0],
  ]);
  expect(store.outboundDms("x", 1)).toHaveLength(1);

  expect(store.pruneMessages(250)).toBe(3); // two DMs and the inbound message
  expect(store.outboundDms("x", 10)).toEqual([]);
  expect(store.outboundDms("y", 10)).toHaveLength(1);
});

test("recorded usage is announced on the event bus", () => {
  const store = new Store(openDb(":memory:"));
  const seen: unknown[] = [];
  const off = bus.on("usage", (e) => void seen.push(e));
  const usage = {
    source: "ai" as const,
    taskId: "t1",
    model: "m",
    inputTokens: 3,
    outputTokens: 2,
    cacheReadTokens: 1,
    cacheWriteTokens: 0,
    costUsd: 0.5,
  };
  store.recordUsage(usage);
  off();
  expect(seen).toEqual([usage]);
  expect(store.usageSince(0).calls).toBe(1);
});

test("a Studio session keeps its draft and chat, changes only what's given, and goes with its chat but not its task", () => {
  const store = new Store(openDb(":memory:"));
  store.insertTask({ id: "t1", description: "ring", code: "old", commandId: null });
  const s = store.createStudioSession({ taskId: "t1", title: "ring", guildId: "g1", draft: "old", base: "old" }, 1000);
  expect(s).toEqual({
    id: s.id,
    kind: "task",
    task_id: "t1",
    order_name: null,
    title: "ring",
    guild_id: "g1",
    model: null,
    effort: null,
    draft: "old",
    base: "old",
    created_at: 1000,
    updated_at: 1000,
  });

  expect(store.updateStudioSession(s.id, { draft: "new" }, 2000)).toBe(true);
  expect(store.updateStudioSession(s.id, { base: "live", draft: "live" }, 2500)).toBe(true); // the task changed and the draft followed
  expect(store.getStudioSession(s.id)).toMatchObject({ draft: "live", base: "live" });
  store.updateStudioSession(s.id, { draft: "new" }, 2600);
  expect(store.updateStudioSession(s.id, { model: "claude-haiku-5-5", effort: "low" }, 3000)).toBe(true);
  expect(store.getStudioSession(s.id)).toMatchObject({
    title: "ring",
    draft: "new",
    model: "claude-haiku-5-5",
    effort: "low",
    updated_at: 3000,
  });
  store.updateStudioSession(s.id, { model: null, effort: null }, 3500); // back to Herald's own
  expect(store.getStudioSession(s.id)).toMatchObject({ model: null, effort: null, draft: "new" });
  expect(store.updateStudioSession(999, { title: "x" })).toBe(false);

  store.addStudioMessage({ session_id: s.id, role: "user", text: "also ring for Colden", code: "new", cost_usd: 0 }, 4000);
  store.addStudioMessage({ session_id: s.id, role: "assistant", text: "Done.", code: "newer", cost_usd: 0.02 }, 5000);
  expect(store.studioMessages(s.id).map((m) => [m.role, m.code])).toEqual([
    ["user", "new"],
    ["assistant", "newer"],
  ]);
  expect(store.getStudioSession(s.id)!.updated_at).toBe(5000); // a message touches its session

  expect(store.deleteStudioSession(s.id)).toBe(true);
  expect(store.getStudioSession(s.id)).toBeNull();
  expect(store.studioMessages(s.id)).toEqual([]);
  expect(store.getTask("t1")!.code).toBe("old");
  expect(store.deleteStudioSession(s.id)).toBe(false);
});

test("a task's or order's latest Studio session is the one touched last", () => {
  const store = new Store(openDb(":memory:"));
  const first = store.createStudioSession({ taskId: "t1", title: "", guildId: null, draft: "", base: null }, 1000);
  const second = store.createStudioSession({ taskId: "t1", title: "", guildId: null, draft: "", base: null }, 2000);
  store.createStudioSession({ taskId: null, title: "", guildId: null, draft: "", base: null }, 3000);
  expect(store.latestStudioSession("task", "t1")!.id).toBe(second.id);
  store.updateStudioSession(first.id, { draft: "edited" }, 4000);
  expect(store.latestStudioSession("task", "t1")!.id).toBe(first.id);
  expect(store.latestStudioSession("task", "t2")).toBeNull();

  // An order's session is linked by the order's name, not mistaken for a task's of the same id.
  const order = store.createStudioSession({ kind: "order", orderName: "wave", title: "", guildId: null, draft: "", base: null }, 5000);
  expect(order).toMatchObject({ kind: "order", order_name: "wave", task_id: null });
  expect(store.latestStudioSession("order", "wave")!.id).toBe(order.id);
  expect(store.latestStudioSession("task", "wave")).toBeNull();
});

test("a Studio session made before orders came to the Studio builds a task", () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO studio_sessions (title, draft, created_at, updated_at) VALUES ('old', '', 1, 1)");
  expect(new Store(db).getStudioSession(1)).toMatchObject({ kind: "task", order_name: null });
});
