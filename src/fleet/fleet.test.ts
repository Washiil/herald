import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Events, type Guild } from "discord.js";
import { parseConfig } from "../config/index.ts";
import { courtierDb } from "../court/sql-guard.ts";
import { openDb, Store } from "../db/index.ts";
import { createClient } from "../discord/client.ts";
import { routeDMs } from "./dm.ts";
import { Fleet } from "./host.ts";
import { servePanel } from "./panel.ts";
import { guildDb, guildPath, migrateLegacy } from "./storage.ts";

const a = "222222222222222222",
  b = "333333333333333333",
  monarch = "444444444444444444",
  member = "555555555555555555";
const tmp = () => mkdtempSync(join(tmpdir(), "herald-fleet-"));
test("migration copies custom tables once and isolates live guild files", () => {
  const dir = tmp();
  try {
    const path = join(dir, "old.db");
    const old = openDb(path);
    old.run("CREATE TABLE x_test (value TEXT)");
    old.run("INSERT INTO x_test VALUES ('private')");
    new Store(old).insertTask({ id: "other", guildId: b, commandId: null, description: "foreign", code: "" });
    old.close();
    migrateLegacy(path, dir, a);
    expect(() => migrateLegacy(path, dir, b)).toThrow();
    const db = guildDb(guildPath(dir, a), a);
    expect(db.query("SELECT * FROM x_test").values()).toEqual([["private"]]);
    expect(new Store(db).getTask("other")?.status).toBe("error");
    const other = guildDb(guildPath(dir, b), b);
    expect(() => other.query("SELECT * FROM x_test")).toThrow();
    expect(() => courtierDb(db, true).run("ATTACH DATABASE 'elsewhere' AS extra")).toThrow();
    db.close();
    other.close();
    expect(() => guildDb(guildPath(dir, a), b)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function until(ok: () => boolean) {
  for (let n = 0; n < 300; n++) {
    if (ok()) return;
    await Bun.sleep(20);
  }
  throw Error("Worker timed out");
}
test("two workers route native reactions, scope panel access and cancel on departure", async () => {
  const dir = tmp();
  const token = "x".repeat(32);
  const config = parseConfig(`monarch_id = "${monarch}"\n[admin]\nenabled=true`, { DISCORD_TOKEN: "test", HERALD_ADMIN_TOKEN: token }, dir);
  if (!config.admin.enabled) throw Error();
  config.admin.port = 0;
  config.admin.host = "127.0.0.1";
  config.admin.courtierLogin = { userId: member, token: "c".repeat(32) };
  const client = createClient();
  const fleet = new Fleet(client, config);
  routeDMs(fleet);
  const panel = servePanel(fleet)!;
  const sends: string[] = [];
  const user = { id: member, username: "test", discriminator: "0", bot: false, avatar: null };
  const bot = { ...user, id: "111111111111111111", bot: true };
  Object.assign(client.rest, {
    request: async ({ fullRoute }: { fullRoute: string }) => {
      sends.push(fullRoute);
      if (fullRoute.endsWith("/messages"))
        return {
          id: "811111111111111112",
          channel_id: "811111111111111111",
          author: bot,
          content: "tasks",
          timestamp: new Date().toISOString(),
          attachments: [],
          embeds: [],
          mentions: [],
          type: 0,
        };
      if (fullRoute.includes("/members/")) return { user, roles: [], joined_at: new Date(0).toISOString() };
      return new ArrayBuffer(0);
    },
  });
  const raw = (t: string, d: object) => client.emit(Events.Raw, { t, d }, 0);
  const channel = (id: string) => `7${id}`;
  try {
    raw("READY", { user: bot, application: { id: bot.id } });
    for (const id of [a, b]) {
      const db = guildDb(guildPath(config.dataRoot, id), id);
      const store = new Store(db);
      if (id === a) store.addCourtier(member, "local");
      store.insertTask({
        id: "same",
        guildId: id,
        ownerId: id === a ? member : null,
        description: `task${id}`,
        commandId: null,
        code: 'task.on("messageCreate",async m=>{await m.react("👍")})',
      });
      db.close();
      const guild = {
        id,
        client,
        name: id,
        available: true,
        channels: { cache: new Map() },
        members: { fetch: async () => ({ user }) },
      } as unknown as Guild;
      client.guilds.cache.set(id, guild);
      client.channels.cache.set(channel(id), { guildId: id, isDMBased: () => false } as any);
      raw("GUILD_CREATE", { id, name: id, roles: [], channels: [{ id: channel(id), type: 0, name: "test" }], members: [] });
    }
    await until(() => !!fleet.instances.get(a)?.port && !!fleet.instances.get(b)?.port);
    const i = fleet.instances.get(a)!;
    expect(await fleet.list(member)).toEqual([{ id: a, name: a, online: true }]);
    expect((await fleet.list(monarch)).length).toBe(2);
    const login = await fetch(`${panel.url.origin}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "c".repeat(32) }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const tasks = (id: string) => fetch(`${panel.url.origin}/api/guilds/${id}/tasks`, { headers: { cookie } });
    expect(await (await tasks(a)).text()).toContain(`task${a}`);
    expect((await tasks(b)).status).toBe(403);
    for (const path of [`/channels/${channel(b)}`, `/guilds/${b}/members`, "/users/@me/guilds"]) {
      await expect(i.broker.run({ kind: "rest", request: { fullRoute: path, method: "GET" } })).rejects.toThrow();
    }
    raw("MESSAGE_CREATE", {
      id: "666666666666666666",
      channel_id: channel(a),
      guild_id: a,
      author: user,
      content: "hello",
      timestamp: new Date().toISOString(),
      attachments: [],
      embeds: [],
      mentions: [],
      type: 0,
    });
    await until(() => sends.some((s) => s.includes("/reactions/")));
    expect(sends.filter((s) => s.includes("/reactions/"))).toHaveLength(1);
    const dmId = "811111111111111111";
    const dm = {
      id: "911111111111111111",
      channel_id: dmId,
      author: user,
      content: `${a} tasks`,
      type: 0,
      timestamp: new Date().toISOString(),
      attachments: [],
      embeds: [],
      mentions: [],
    };
    raw("MESSAGE_CREATE", dm);
    client.emit(Events.MessageCreate, { ...dm, inGuild: () => false } as any);
    await until(() => sends.includes(`/channels/${dmId}/messages`));
    await expect(i.broker.run({ kind: "rest", request: { method: "GET", fullRoute: `/channels/${dmId}/messages` } })).rejects.toThrow();
    const other = fleet.instances.get(b)!;
    await expect(
      other.broker.run({ kind: "rest", request: { method: "POST", fullRoute: `/channels/${dmId}/messages`, body: { content: "wrong" } } }),
    ).rejects.toThrow();
    await fleet.restart(other.guild);
    await until(() => !!fleet.instances.get(b)?.port);
    expect(fleet.instances.get(a)).toBe(i);
    await expect(other.broker.run({ kind: "rest", request: { method: "GET", fullRoute: `/guilds/${b}` } })).rejects.toThrow();
    raw("GUILD_MEMBER_REMOVE", { guild_id: a, user });
    await Bun.sleep(60);
    expect((await tasks(a)).status).toBe(403);
    const view = guildDb(guildPath(config.dataRoot, a), a);
    expect(new Store(view).getTask("same")?.status).toBe("cancelled");
    view.close();
  } finally {
    await panel.stop(true);
    await fleet.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);
