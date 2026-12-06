import { expect, test } from "bun:test";
import {
  acting,
  cancelPermission,
  checkCourtierSql,
  courtierDb,
  courtierDenial,
  courtierMayCall,
  CourtierForbiddenError,
  installRestGuard,
  type Requester,
} from "./index.ts";
import { openDb } from "../db/index.ts";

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
    ["PATCH", "/guilds/1/members/2"], // member edit with no body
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

test("courtiers may change nicknames, timeouts and voice state, but not roles, Herald or the monarch", () => {
  const PROTECTED = { "777": "the monarch", "555": "Herald" };
  const edit = (body: unknown, who = "2") => courtierDenial({ method: "PATCH", fullRoute: `/guilds/1/members/${who}`, body }, PROTECTED);
  expect(edit({ nick: "peasant" })).toBeNull();
  expect(edit({ communicationDisabledUntil: 1, communication_disabled_until: "2026-12-07T00:00:00.000Z" })).toBeNull(); // discord.js timeout()
  expect(edit({ communication_disabled_until: null })).toBeNull(); // lift a timeout
  expect(edit({ mute: true })).toBeNull();
  expect(edit({ deaf: true })).toBeNull();
  expect(edit({ channel_id: "9", channel: undefined })).toBeNull(); // move (undefined keys never reach Discord)
  expect(edit({ channel_id: null })).toBeNull(); // disconnect
  expect(edit({ nick: "x", roles: ["3"] })).toContain("roles");
  expect(edit({ flags: 1 })).not.toBeNull();
  expect(edit({})).not.toBeNull();
  expect(edit("nick=x")).not.toBeNull();
  // Herald's own nickname, by @me or by its id
  expect(edit({ nick: "herald the fool" }, "@me")).toBe("changing Herald");
  expect(edit({ nick: "herald the fool" }, "%40me")).toBe("changing Herald"); // as discord.js's editMe() sends it
  expect(edit({ nick: "herald the fool" }, "555")).toBe("changing Herald");
  // Nothing aimed at the monarch
  for (const body of [{ nick: "jester" }, { communication_disabled_until: "2026-12-07T00:00:00.000Z" }, { mute: true }, { channel_id: null }]) {
    expect(edit(body, "777")).toBe("changing the monarch");
  }
  expect(courtierMayCall("PATCH", "/guilds/1/members/2", { nick: "ok" })).toBe(true);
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

test("the monarch may cancel any task; a courtier only their own", () => {
  const owners: Record<string, string | null> = { tm: null, tc: "c1", tz: "z9" };
  const tasks = { ownerOf: (id: string) => (id in owners ? owners[id] : undefined) };
  expect(["tm", "tc", "tz", "tx"].map((id) => cancelPermission(tasks, id, MONARCH))).toEqual(["ok", "ok", "ok", "missing"]);
  expect(["tm", "tc", "tz", "tx"].map((id) => cancelPermission(tasks, id, COURTIER))).toEqual(["not-yours", "ok", "not-yours", "missing"]);
});
