import { expect, test } from "bun:test";
import { migrate, openDb, Store } from "./index.ts";

test("migrations apply once and are idempotent", () => {
  const db = openDb(":memory:");
  migrate(db); // second run is a no-op
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  expect(user_version).toBeGreaterThanOrEqual(2);
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  expect(tables).toEqual(expect.arrayContaining(["tasks", "commands", "kv", "usage"]));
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
