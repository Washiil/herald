import { expect, test } from "bun:test";
import { acting, checkCourtierSql, courtierDb, courtierMayCall, CourtierForbiddenError, installRestGuard, type Requester } from "./court.ts";
import { openDb } from "./db.ts";

const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };
const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };

test("courtier allowlist: read, post, react; nothing destructive", () => {
  const allowed: [string, string][] = [
    ["GET", "/guilds/1/members"],
    ["POST", "/channels/1/messages"],
    ["POST", "/channels/1/typing"],
    ["PATCH", "/channels/1/messages/2"],
    ["PUT", "/channels/1/messages/2/reactions/%F0%9F%94%94/@me"],
    ["DELETE", "/channels/1/messages/2/reactions/%F0%9F%94%94/@me"],
    ["POST", "/channels/1/messages/2/threads"],
    ["POST", "/users/@me/channels"],
  ];
  const denied: [string, string][] = [
    ["DELETE", "/guilds/1/members/2"], // kick
    ["PUT", "/guilds/1/bans/2"], // ban
    ["PATCH", "/guilds/1/members/2"], // nickname, timeout
    ["PUT", "/guilds/1/members/2/roles/3"], // give a role
    ["DELETE", "/channels/1/messages/2"], // delete a message
    ["POST", "/channels/1/messages/bulk-delete"],
    ["DELETE", "/channels/1/messages/2/reactions/x/2"], // someone else's reaction
    ["POST", "/guilds/1/roles"],
    ["PATCH", "/guilds/1"],
    ["PATCH", "/channels/1"],
    ["DELETE", "/channels/1"],
    ["POST", "/channels/1/webhooks"],
  ];
  for (const [m, r] of allowed) expect([m, r, courtierMayCall(m, r)]).toEqual([m, r, true]);
  for (const [m, r] of denied) expect([m, r, courtierMayCall(m, r)]).toEqual([m, r, false]);
});

test("the REST guard blocks courtiers only, including inside timers", async () => {
  class FakeRest {
    calls: string[] = [];
    async queueRequest(req: { method: string; fullRoute: string }) {
      this.calls.push(`${req.method} ${req.fullRoute}`);
      return "ok";
    }
  }
  const rest = new FakeRest();
  installRestGuard(rest);
  installRestGuard(rest); // idempotent
  const kick = { method: "DELETE", fullRoute: "/guilds/1/members/2" };

  expect(await rest.queueRequest(kick)).toBe("ok"); // nobody acting: allowed
  expect(await acting.run(MONARCH, () => rest.queueRequest(kick))).toBe("ok");
  await expect(acting.run(COURTIER, () => rest.queueRequest(kick))).rejects.toBeInstanceOf(CourtierForbiddenError);
  expect(await acting.run(COURTIER, () => rest.queueRequest({ method: "POST", fullRoute: "/channels/1/messages" }))).toBe("ok");

  const later = await acting.run(COURTIER, () => new Promise((resolve) => setTimeout(() => resolve(rest.queueRequest(kick).catch((e) => e)), 1)));
  expect(later).toBeInstanceOf(CourtierForbiddenError);
  expect(rest.calls).toEqual(["DELETE /guilds/1/members/2", "DELETE /guilds/1/members/2", "POST /channels/1/messages"]);
});

test("courtier SQL may use x_ tables but not Herald's tables or schema changes", () => {
  expect(() => checkCourtierSql("INSERT INTO x_bro_counts VALUES (?, 1)")).not.toThrow();
  expect(() => checkCourtierSql("SELECT name FROM sqlite_master WHERE name LIKE 'x_%'")).not.toThrow();
  expect(() => checkCourtierSql("UPDATE x_scores SET n = n + 1")).not.toThrow();
  for (const sql of ["DELETE FROM courtiers", "SELECT * FROM commands", "UPDATE tasks SET status='x'", "DROP TABLE x_bro", "PRAGMA writable_schema=1", "ATTACH 'a.db' AS a"]) {
    expect(() => checkCourtierSql(sql)).toThrow(CourtierForbiddenError);
  }
});

test("courtierDb proxies the database with checks", () => {
  const db = courtierDb(openDb(":memory:"));
  db.exec("CREATE TABLE IF NOT EXISTS x_t (n INTEGER)");
  db.query("INSERT INTO x_t VALUES (?)").run(3);
  expect(db.query("SELECT n FROM x_t").get()).toEqual({ n: 3 });
  expect(() => db.query("SELECT * FROM kv").all()).toThrow(CourtierForbiddenError);
  expect(() => db.exec("DROP TABLE x_t")).toThrow(CourtierForbiddenError);
});
