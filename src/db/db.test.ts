import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_TABLES, migrate, NO_SEEDS, type OutboundDmRow, openDb, Store } from "./index.ts";
import { relabelGuessedOutcomes } from "./migrations.ts";

/** The last `limit` DMs Herald logged to `userId`, newest first (the panel reads them with its own SQL). */
function dmsTo(store: Store, userId: string, limit: number): OutboundDmRow[] {
  return store.db.query("SELECT * FROM outbound_dms WHERE user_id = ? ORDER BY id DESC LIMIT ?").all(userId, limit) as OutboundDmRow[];
}

test("migrations apply once and are idempotent", () => {
  const db = openDb(":memory:");
  migrate(db); // second run is a no-op
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  expect(user_version).toBeGreaterThanOrEqual(2);
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  expect(tables).toEqual(expect.arrayContaining(["tasks", "commands", "kv", "usage"]));
});

/** The names `sql` lists (a `name` column), in order. */
const names = (db: Database, sql: string, ...params: string[]) => (db.query(sql).all(...params) as { name: string }[]).map((r) => r.name);
const tablesOf = (db: Database) => names(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
const columnsOf = (db: Database, table: string) => names(db, "SELECT name FROM pragma_table_info(?)", table);
const indexesOf = (db: Database, table: string) => names(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?", table);
const versionOf = (db: Database) => (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
/** The version just before orders were dropped (shipped migrations never change, so neither does it). */
const BEFORE_ORDERS_WENT = 21;
/** The version just before statuses came. */
const BEFORE_STATUSES = 22;
/** The version just before tasks could issue decrees. */
const BEFORE_TASK_DECREES = 23;
/** The version just before notes came. */
const BEFORE_NOTES = 24;
/** The version just before Studio sessions and the panel's usage kept whose they are. */
const BEFORE_OWNERS = 25;
/** The version just before tasks had commands. */
const BEFORE_TASK_COMMANDS = 26;
/** The version just before courtiers had powers. */
const BEFORE_POWERS = 27;

test("a database from before orders went loses its orders and order sessions, and an order cast reads as a decree", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_ORDERS_WENT);
  // Two saved orders; a cast of one, logged as a command (with the code it ran) given by a logged message, next to a
  // decree, a built-in and an ignored message; and a Studio session building an order, with its chat, next to a task's.
  db.run(`INSERT INTO orders (name, description, code, created_at, owner_id) VALUES
    ('wave', 'wave back', 'return 1;', 1, NULL), ('joke', 'tell one', 'return 2;', 2, 'c1')`);
  const cast = '[{"tool":"order","description":"wave","code":"return 1;"}]';
  db.run(`INSERT INTO commands (id, at, channel_id, text, code, status, outcome, user_id, message_id) VALUES
    (7, 3, 'c1', 'wave hi', '${cast}', 'ok', 'Order "wave" cast.', 'm', 'msg7'),
    (8, 4, 'c1', 'ring the bell', '[]', 'ok', 'Rang.', 'm', 'msg8')`);
  db.run(`INSERT INTO inbound_messages (id, at, user_id, user_name, channel_id, is_dm, text, handled_as, command_id) VALUES
    (1, 3, 'm', 'queen', 'c1', 1, 'wave hi', 'order', 7), (2, 4, 'm', 'queen', 'c1', 1, 'ring the bell', 'decree', 8),
    (3, 5, 'm', 'queen', 'c1', 1, 'tasks', 'builtin', NULL), (4, 6, 'x', 'zed', 'c1', 1, 'let me in', 'ignored', NULL)`);
  db.run(`INSERT INTO studio_sessions (id, kind, task_id, order_name, title, draft, created_at, updated_at) VALUES
    (1, 'task', 't1', NULL, 'ring', 'task.on("x", () => {});', 1, 1), (2, 'order', NULL, 'wave', 'wave back', 'return 1;', 2, 2)`);
  db.run(`INSERT INTO studio_messages (session_id, at, role, text, code) VALUES
    (1, 1, 'user', 'ring for Colden', NULL), (2, 2, 'user', 'wave back', NULL), (2, 3, 'assistant', 'Done.', 'return 1;')`);

  migrate(db);
  expect(versionOf(db)).toBe(latest);
  expect(tablesOf(db)).not.toContain("orders");
  expect(columnsOf(db, "studio_sessions")).not.toContain("order_name");
  expect(indexesOf(db, "studio_sessions")).toEqual(["studio_sessions_updated", "studio_sessions_task"]);
  const store = new Store(db);
  expect(store.getStudioSession(2)).toBeNull();
  expect(store.getStudioSession(1)).toEqual({
    id: 1,
    kind: "task",
    task_id: "t1",
    title: "ring",
    guild_id: null,
    model: null,
    effort: null,
    draft: 'task.on("x", () => {});',
    base: null,
    created_at: 1,
    updated_at: 1,
    user_id: null,
  });
  expect(db.query("SELECT session_id, text FROM studio_messages").all()).toEqual([{ session_id: 1, text: "ring for Colden" }]);
  expect(store.inbound({ limit: 10 }).map((m) => [m.id, m.handled_as, m.command_id])).toEqual([
    [4, "ignored", null],
    [3, "builtin", null],
    [2, "decree", 8],
    [1, "decree", 7],
  ]);
  // The cast's command row is history, kept as it was: the message still leads to it, and its code still reads.
  expect(store.commandByMessage("msg7")).toMatchObject({ id: 7, text: "wave hi", status: "ok", code: cast });
});

test("a fresh database has Herald's tables but no orders, and Studio sessions without an order's name", () => {
  const db = openDb(":memory:");
  expect(tablesOf(db)).toEqual(expect.arrayContaining([...CORE_TABLES]));
  expect(tablesOf(db)).not.toContain("orders");
  expect(columnsOf(db, "studio_sessions")).toEqual([
    "id",
    "task_id",
    "title",
    "guild_id",
    "model",
    "effort",
    "draft",
    "base",
    "created_at",
    "updated_at",
    "kind",
    "user_id",
  ]);
  expect(indexesOf(db, "studio_sessions")).toEqual(["studio_sessions_updated", "studio_sessions_task"]);
});

test("a database from before statuses gains their table, empty, and its indexes; a fresh one has it too", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_STATUSES);
  expect(tablesOf(db)).not.toContain("herald_statuses");
  db.run("INSERT INTO kv (key, value) VALUES ('kept', '1')");
  migrate(db);
  expect(versionOf(db)).toBe(latest);
  expect(columnsOf(db, "herald_statuses")).toEqual(["guild_id", "user_id", "name", "set_at", "expires_at", "by_user", "by_task"]);
  expect(indexesOf(db, "herald_statuses")).toEqual([
    "sqlite_autoindex_herald_statuses_1",
    "herald_statuses_expiry",
    "herald_statuses_name",
  ]);
  expect(db.query("SELECT COUNT(*) AS n FROM herald_statuses").get()).toEqual({ n: 0 });
  expect(new Store(db).kvGet("kept")).toBe(1);
  expect(CORE_TABLES).toContain("herald_statuses");
  expect(tablesOf(openDb(":memory:"))).toContain("herald_statuses");
});

test("a database from before tasks issued decrees gains the issuing task on decrees and the writing one on tasks, none set", () => {
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_TASK_DECREES);
  db.run("INSERT INTO commands (at, channel_id, text, user_id) VALUES (1, 'c', 'ring', 'm')");
  const commandId = (db.query("SELECT id FROM commands").get() as { id: number }).id;
  db.run("INSERT INTO tasks (id, description, code, created_at, command_id) VALUES ('t1', 'bell', 'c', 1, ?)", [commandId]);
  migrate(db);
  expect(columnsOf(db, "commands")).toContain("task_id");
  expect(indexesOf(db, "commands")).toContain("commands_task");
  expect(columnsOf(db, "tasks")).toContain("written_by_task");
  const store = new Store(db);
  expect(store.getCommand(commandId)!.task_id).toBeNull();
  expect(store.getTask("t1")!.written_by_task).toBeNull();

  // A decree a task issued names it; a task its code made, or changed, names that task for good.
  const issued = store.insertCommand({ channelId: "", text: "answer", userId: "c1", taskId: "t1" });
  expect(store.getCommand(issued)).toMatchObject({ task_id: "t1", message_id: null, channel_id: "" });
  store.insertTask({ id: "t2", description: "made", code: "c", commandId: issued, writtenByTask: "t1" });
  expect(store.getTask("t2")!.written_by_task).toBe("t1");
  store.updateTask("t2", { code: "c2", description: "made" });
  store.updateTask("t1", { code: "c2", description: "bell", writtenByTask: "t9" });
  expect([store.getTask("t2")!.written_by_task, store.getTask("t1")!.written_by_task]).toEqual(["t1", "t9"]);
});

test("a database from before Studio sessions had owners keeps its sessions as the monarch's, and its usage as it was charged", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_OWNERS);
  expect(columnsOf(db, "studio_sessions")).not.toContain("user_id");
  db.run(`INSERT INTO studio_sessions (id, task_id, title, draft, created_at, updated_at) VALUES (1, 't1', 'ring', 'x', 1, 1)`);
  db.run(`INSERT INTO usage (at, source, model, input_tokens, output_tokens, cost_usd) VALUES (1, 'admin', 'm', 1, 1, 0.5)`);

  migrate(db);
  expect(versionOf(db)).toBe(latest);
  expect(columnsOf(db, "usage")).toContain("user_id");
  const store = new Store(db);
  expect(store.getStudioSession(1)).toMatchObject({ id: 1, title: "ring", user_id: null });
  expect(store.latestStudioSession("t1")!.id).toBe(1); // the monarch's, as every session from before is
  expect(store.latestStudioSession("t1", "c1")).toBeNull();
  expect(db.query("SELECT user_id, cost_usd FROM usage").all()).toEqual([{ user_id: null, cost_usd: 0.5 }]);
  // New ones say whose they are.
  expect(store.createStudioSession({ title: "", guildId: null, draft: "", base: null, userId: "c1" }).user_id).toBe("c1");
  store.recordUsage({
    source: "admin",
    userId: "c1",
    model: "m",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 1,
  });
  expect(db.query("SELECT user_id FROM usage ORDER BY id").all()).toEqual([{ user_id: null }, { user_id: "c1" }]);
});

test("a status is one row per server, member and name; setting it again keeps when it began; one whose time is up is gone at once", () => {
  const store = new Store(openDb(":memory:"));
  const put = (name: string, at: number, expiresAt: number | null, byUser = "m") =>
    store.putStatus({ guildId: "g1", userId: "u1", name, at, expiresAt, byUser, byTask: null });
  expect(put("cursed", 100, 1000)).toBe(true);
  expect(put("cursed", 200, 5000, "c1")).toBe(false); // again, before its time is up
  expect(store.statusesOf("g1", "u1", 300)).toEqual([
    { guild_id: "g1", user_id: "u1", name: "cursed", set_at: 100, expires_at: 5000, by_user: "c1", by_task: null },
  ]);
  expect(store.statusesOf("g1", "u1", 5000)).toEqual([]); // its time is up
  expect(store.dueStatuses(5000).map((s) => s.name)).toEqual(["cursed"]);
  expect(put("cursed", 6000, null)).toBe(true); // a new one, in place of the one whose time was up
  expect(store.statusesOf("g1", "u1", 7000)[0]).toMatchObject({ set_at: 6000, expires_at: null });
  expect([
    store.nextStatusExpiry(),
    store.deleteStatus("g1", "u1", "cursed", 7000),
    store.deleteStatus("g1", "u1", "cursed", 7000),
  ]).toEqual([null, true, false]);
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
  for (const damaged of ["{not json", "null"]) {
    store.db.run("UPDATE herald_state SET value = ? WHERE key = 'model_choice'", [damaged]);
    expect(store.modelChoice()).toBeNull();
  }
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
  const store = new Store(openDb(":memory:", { blockedChannels: ["100000000000000001", "100000000000000002"] }));
  expect([...store.blockedChannelIds()]).toEqual(["100000000000000001", "100000000000000002"]);
  expect(store.blockChannel("42", "staff")).toBe(true);
  expect(store.blockChannel("42", "staff")).toBe(false);
  expect(store.unblockChannel("100000000000000001")).toBe(true);
  migrate(store.db, { blockedChannels: ["100000000000000001"] }); // re-running migrations doesn't bring an unblocked default back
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

test("a database from before tasks had commands keeps its inbox as it was, and new messages say which task's command they were", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_TASK_COMMANDS);
  expect(columnsOf(db, "inbound_messages")).not.toContain("task_id");
  db.run(`INSERT INTO inbound_messages (at, user_id, user_name, channel_id, is_dm, text, handled_as, command_id)
    VALUES (1, 'm', 'queen', 'c1', 1, 'ring the bell', 'decree', 8)`);

  migrate(db);
  expect(versionOf(db)).toBe(latest);
  const store = new Store(db);
  const message = { at: 2, userId: "x", userName: "zed", guildId: "g1", channelId: "c1", isDm: false, text: "@herald roll" };
  store.logInbound({ ...message, handledAs: "task", commandId: null, taskId: "t1ab" });
  expect(store.inbound({ limit: 10 }).map((m) => [m.handled_as, m.command_id, m.task_id])).toEqual([
    ["task", null, "t1ab"],
    ["decree", 8, null],
  ]);
  expect(store.inbound({ handledAs: "task", limit: 10 }).map((m) => m.user_id)).toEqual(["x"]);
});

test("a database from before powers keeps its courtiers, granted none; a fresh one has them too", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_POWERS);
  expect(columnsOf(db, "courtiers")).not.toContain("powers");
  db.run("INSERT INTO courtiers (user_id, name, added_at) VALUES ('c1', 'Colden', 1)");

  migrate(db);
  expect(versionOf(db)).toBe(latest);
  expect(columnsOf(db, "courtiers")).toEqual(["user_id", "name", "added_at", "powers"]);
  const store = new Store(db);
  expect([store.getCourtier("c1")?.name, store.courtierPowers("c1")]).toEqual(["Colden", []]);
  expect(store.setCourtierPowers("c1", ["kick", "ban", "kick"])).toBe(true);
  expect(store.courtierPowers("c1")).toEqual(["kick", "ban"]);
  expect(columnsOf(openDb(":memory:"), "courtiers")).toEqual(["user_id", "name", "added_at", "powers"]);
});

test("a courtier's powers: set whole, kept through a rename, gone with them when dismissed, none when appointed again", () => {
  const store = new Store(openDb(":memory:"));
  store.addCourtier("c1", "Colden");
  store.addCourtier("c2", "Viv");
  expect(store.courtierPowers("c1")).toEqual([]);
  store.setCourtierPowers("c1", ["kick", "pins"]);
  store.setCourtierPowers("c2", ["roles"]);
  expect(store.setCourtierPowers("c1", ["pins", "delete-messages"])).toBe(true); // the whole list, in place of the last
  store.addCourtier("c1", "Colden the Bold"); // appointing them again only renames them
  expect([store.courtierPowers("c1"), store.courtierPowers("c2")]).toEqual([["pins", "delete-messages"], ["roles"]]);
  expect(store.setCourtierPowers("c1", [])).toBe(true);
  expect(store.courtierPowers("c1")).toEqual([]);

  store.setCourtierPowers("c1", ["kick"]);
  expect(store.removeCourtier("c1")).toBe(true);
  expect(store.courtierPowers("c1")).toEqual([]);
  expect(store.setCourtierPowers("c1", ["kick"])).toBe(false); // nobody outside the court holds a power
  store.addCourtier("c1", "Colden");
  expect([store.courtierPowers("c1"), store.courtierPowers("c2")]).toEqual([[], ["roles"]]);

  // Keys are kept as given (the registry decides which mean anything); a damaged list reads as none.
  store.setCourtierPowers("c2", ["roles", "summon-dragons"]);
  expect(store.courtierPowers("c2")).toEqual(["roles", "summon-dragons"]);
  for (const damaged of ["{not json", '"kick"', '{"kick":true}', "null"]) {
    store.db.run("UPDATE courtiers SET powers = ? WHERE user_id = 'c2'", [damaged]);
    expect([damaged, store.courtierPowers("c2")]).toEqual([damaged, []]);
  }
  store.db.run(`UPDATE courtiers SET powers = '["kick", 7, null]' WHERE user_id = 'c2'`);
  expect(store.courtierPowers("c2")).toEqual(["kick"]);
});

test("inbound messages are listed newest first by any mix of filters, and pruned by age", () => {
  const store = new Store(openDb(":memory:"));
  const message = {
    userName: "n",
    guildId: null,
    channelId: "c",
    isDm: true,
    text: "hi",
    handledAs: "ignored" as const,
    commandId: null,
    taskId: null,
  };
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
    taskId: null,
  });

  expect(dmsTo(store, "x", 10).map((m) => [m.at, m.files])).toEqual([
    [200, 1],
    [100, 0],
  ]);
  expect(dmsTo(store, "x", 1)).toHaveLength(1);

  expect(store.pruneMessages(250)).toBe(3); // two DMs and the inbound message
  expect(dmsTo(store, "x", 10)).toEqual([]);
  expect(dmsTo(store, "y", 10)).toHaveLength(1);
});

test("a Studio session keeps its draft and chat, changes only what's given, and goes with its chat but not its task", () => {
  const store = new Store(openDb(":memory:"));
  store.insertTask({ id: "t1", description: "ring", code: "old", commandId: null });
  const s = store.createStudioSession({ taskId: "t1", title: "ring", guildId: "g1", draft: "old", base: "old" }, 1000);
  expect(s).toEqual({
    id: s.id,
    kind: "task",
    task_id: "t1",
    title: "ring",
    guild_id: "g1",
    model: null,
    effort: null,
    draft: "old",
    base: "old",
    created_at: 1000,
    updated_at: 1000,
    user_id: null,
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

test("a task's latest Studio session is the one touched last", () => {
  const store = new Store(openDb(":memory:"));
  const first = store.createStudioSession({ taskId: "t1", title: "", guildId: null, draft: "", base: null }, 1000);
  const second = store.createStudioSession({ taskId: "t1", title: "", guildId: null, draft: "", base: null }, 2000);
  store.createStudioSession({ taskId: null, title: "", guildId: null, draft: "", base: null }, 3000);
  expect(store.latestStudioSession("t1")!.id).toBe(second.id);
  store.updateStudioSession(first.id, { draft: "edited" }, 4000);
  expect(store.latestStudioSession("t1")!.id).toBe(first.id);
  expect(store.latestStudioSession("t2")).toBeNull();
});

test("a database from before notes gains their table, empty, and its index; a fresh one has it too", () => {
  const latest = versionOf(openDb(":memory:"));
  const db = new Database(":memory:");
  migrate(db, NO_SEEDS, BEFORE_NOTES);
  expect([tablesOf(db).includes("herald_statuses"), columnsOf(db, "commands").includes("task_id")]).toEqual([true, true]);
  expect(tablesOf(db)).not.toContain("herald_notes");
  db.run("INSERT INTO kv (key, value) VALUES ('kept', '1')");
  migrate(db);
  expect(versionOf(db)).toBe(latest);
  expect(columnsOf(db, "herald_notes")).toEqual(["id", "user_id", "text", "at", "by_user", "command_id"]);
  expect(indexesOf(db, "herald_notes")).toEqual(["herald_notes_user"]);
  expect(db.query("SELECT COUNT(*) AS n FROM herald_notes").get()).toEqual({ n: 0 });
  expect(new Store(db).kvGet("kept")).toBe(1);
  expect(CORE_TABLES).toContain("herald_notes");
  expect(tablesOf(openDb(":memory:"))).toContain("herald_notes");
});

test("a person's notes: the most recently saved first, only the latest kept, an edit counting as saved anew", () => {
  const store = new Store(openDb(":memory:"));
  const add = (userId: string, text: string, at: number) => store.addNote({ userId, text, at, byUser: userId, commandId: 7 }, 3);
  expect(add("u1", "a", 100)).toEqual({
    note: { id: 1, user_id: "u1", text: "a", at: 100, by_user: "u1", command_id: 7 },
    dropped: 0,
  });
  add("u1", "b", 200);
  add("u2", "theirs", 250);
  add("u1", "c", 300);
  add("u1", "c again, in the same moment", 300); // a tie goes to the later id
  expect(store.notesOf("u1").map((n) => n.text)).toEqual(["c again, in the same moment", "c", "b"]); // "a" dropped, 3 kept
  expect(add("u1", "d", 400).dropped).toBe(1);
  expect(store.notesOf("u1").map((n) => n.text)).toEqual(["d", "c again, in the same moment", "c"]);
  expect(store.notesOf("u2").map((n) => n.text)).toEqual(["theirs"]); // another's are their own

  // An edit keeps the id but counts as saved then, by whoever edited it, in no decree: so it's the most recent.
  const c = store.notesOf("u1").find((n) => n.text === "c")!;
  expect(store.rewriteNote(c.id, { text: "c, edited", at: 500, byUser: "m" })).toEqual({
    id: c.id,
    user_id: "u1",
    text: "c, edited",
    at: 500,
    by_user: "m",
    command_id: null,
  });
  expect(store.notesOf("u1").map((n) => n.text)).toEqual(["c, edited", "d", "c again, in the same moment"]);
  expect(store.rewriteNote(999, { text: "x", at: 1, byUser: "m" })).toBeNull();
  expect([store.deleteNote(c.id), store.deleteNote(c.id), store.getNote(c.id)]).toEqual([true, false, null]);
});

test("a note just saved is kept whatever its time says; the oldest of the rest make room for it", () => {
  const store = new Store(openDb(":memory:"));
  const add = (text: string, at: number) => store.addNote({ userId: "u1", text, at, byUser: "u1", commandId: null }, 3);
  add("ahead 1", 9000);
  add("ahead 2", 9100);
  add("ahead 3", 9200);
  // The clock was set back, or these were stored with a time still to come: by its time, the new note is the oldest.
  const said = add("said now", 100);
  expect([said.dropped, store.getNote(said.note.id)?.text]).toEqual([1, "said now"]);
  expect(store.notesOf("u1").map((n) => n.text)).toEqual(["ahead 3", "ahead 2", "said now"]);
});

test("opening a newer database refuses the downgrade without changing the file or journal mode", () => {
  const dir = mkdtempSync(join(tmpdir(), "herald-version-"));
  try {
    const path = join(dir, "newer.db");
    const db = new Database(path, { create: true });
    db.exec("PRAGMA journal_mode = DELETE; PRAGMA user_version = 9999;");
    expect(() => migrate(db)).toThrow("Unsupported database version 9999");
    db.close();
    expect(() => openDb(path)).toThrow("Unsupported database version 9999");
    const check = new Database(path, { readonly: true });
    expect(versionOf(check)).toBe(9999);
    expect(check.query("PRAGMA journal_mode").values()).toEqual([["delete"]]);
    expect(tablesOf(check)).toEqual([]);
    check.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
