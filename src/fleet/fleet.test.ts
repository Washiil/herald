import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Events, type Guild } from "discord.js";
import type { FleetOverviewResponse, FleetResponse } from "../admin/api.ts";
import { fakeClaude, text } from "../ai/fake-claude.ts";
import { parseConfig } from "../config/index.ts";
import { courtierDb } from "../court/sql-guard.ts";
import { openDb, Store } from "../db/index.ts";
import { createClient } from "../discord/client.ts";
import { routeDMs } from "./dm.ts";
import { Fleet } from "./host.ts";
import { servePanel } from "./panel.ts";
import { guildDb, guildPath, migrateLegacy, registry } from "./storage.ts";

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
/**
 * A fleet in guilds `a` and `b` (each with a task, `member` a courtier in `a`'s court) and its panel, both workers up.
 * `close` stops them and removes their files.
 */
async function twoGuilds() {
  const dir = tmp();
  const token = "x".repeat(32);
  const config = parseConfig(`monarch_id = "${monarch}"\n[admin]\nenabled=true`, { DISCORD_TOKEN: "test", HERALD_ADMIN_TOKEN: token }, dir);
  if (!config.admin.enabled) throw Error();
  config.admin.port = 0;
  config.admin.host = "127.0.0.1";
  config.admin.courtierLogin = { userId: member, token: "c".repeat(32) };
  const client = createClient();
  const { claude } = fakeClaude(() => ({ content: [text("Hello from Claude")] }));
  const fleet = new Fleet(client, config, claude.api);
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
      iconURL: () => (id === a ? "https://cdn.discordapp.com/icons/a/hash.webp" : null),
      available: true,
      shardId: 0,
      channels: { cache: new Map() },
      members: { fetch: async () => ({ user }) },
    } as unknown as Guild;
    client.guilds.cache.set(id, guild);
    client.channels.cache.set(channel(id), { guildId: id, isDMBased: () => false } as any);
    raw("GUILD_CREATE", { id, name: id, roles: [], channels: [{ id: channel(id), type: 0, name: "test" }], members: [] });
  }
  await until(() => !!fleet.instances.get(a)?.port && !!fleet.instances.get(b)?.port);
  /** A session cookie for the token login of `who`. */
  const login = async (who: "monarch" | "courtier") => {
    const res = await fetch(`${panel.url.origin}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: who === "monarch" ? token : "c".repeat(32) }),
    });
    return res.headers.get("set-cookie")!.split(";")[0]!;
  };
  const close = async () => {
    await panel.stop(true);
    await fleet.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { config, client, fleet, panel, sends, user, raw, channel, login, close };
}

test("a guild worker can ask Claude through the host with the SDK's credentials", async () => {
  const { panel, login, close } = await twoGuilds();
  try {
    const cookie = await login("courtier");
    const response = await fetch(`${panel.url.origin}/api/guilds/${a}/ai/ask`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ question: "hello" }),
    });
    expect(await response.json()).toMatchObject({ answer: "Hello from Claude", calls: 1 });
  } finally {
    await close();
  }
}, 15000);

test("two workers route native reactions, scope panel access and cancel on departure", async () => {
  const { config, client, fleet, panel, sends, user, raw, channel, login, close } = await twoGuilds();
  try {
    const i = fleet.instances.get(a)!;
    expect(await fleet.list(member)).toEqual([
      { id: a, name: a, icon: "https://cdn.discordapp.com/icons/a/hash.webp", status: "running", members: null },
    ]);
    expect((await fleet.list(monarch)).length).toBe(2);
    const cookie = await login("courtier");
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
    await close();
  }
}, 15000);

test("the monarch sees every server, stops and starts its workers, and views the panel as a courtier read only", async () => {
  const { config, client, fleet, panel, raw, login, close } = await twoGuilds();
  const get = (path: string, cookie: string) => fetch(`${panel.url.origin}${path}`, { headers: { cookie } });
  const post = (path: string, cookie: string) =>
    fetch(`${panel.url.origin}${path}`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" });
  try {
    const monarchCookie = await login("monarch");
    const courtierCookie = await login("courtier");
    // The switcher's list: a courtier only the server whose court they're in.
    const fleetOf = async (cookie: string) => (await (await get("/api/fleet", cookie)).json()) as FleetResponse;
    expect((await fleetOf(courtierCookie)).map((s) => s.id)).toEqual([a]);
    expect((await fleetOf(monarchCookie)).map((s) => s.status)).toEqual(["running", "running"]);

    // The Guilds page: each server's summary, from its worker; the monarch's alone.
    expect((await get("/api/fleet/health", courtierCookie)).status).toBe(403);
    expect(await (await get("/api/fleet/health", monarchCookie)).json()).toMatchObject({ guilds: 2 });
    expect((await get("/api/fleet/overview", courtierCookie)).status).toBe(403);
    const overview = (await (await get("/api/fleet/overview", monarchCookie)).json()) as FleetOverviewResponse;
    expect(overview.find((g) => g.id === a)?.summary).toMatchObject({ courtiers: 1, tasks: { active: 1 } });
    expect(overview.find((g) => g.id === b)?.summary).toMatchObject({ courtiers: 0 });
    expect(overview.map((g) => g.icon)).toEqual(["https://cdn.discordapp.com/icons/a/hash.webp", null]);
    expect(overview[0]?.since).toBeGreaterThan(0);

    // Stopping is the monarch's, sticks across Discord sending the server again and the registry being reopened, and starting undoes it.
    expect((await post(`/api/fleet/${b}/stop`, courtierCookie)).status).toBe(403);
    expect(await (await post(`/api/fleet/${b}/stop`, monarchCookie)).json()).toMatchObject({ id: b, status: "stopped" });
    expect(fleet.instances.has(b)).toBe(false);
    raw("GUILD_CREATE", { id: b, name: b, roles: [], channels: [], members: [] });
    await Bun.sleep(100);
    expect(fleet.instances.has(b)).toBe(false);
    expect((await get(`/api/guilds/${b}/tasks`, monarchCookie)).status).toBe(403);
    const kept = registry(config.dataRoot);
    expect(kept.query("SELECT stopped FROM guilds WHERE id=?").get(b)).toEqual({ stopped: 1 });
    kept.close();
    const restarted = new Fleet(client, config); // Herald started again on the same data
    expect(restarted.status(b)).toBe("stopped");
    expect(restarted.status(a)).toBe("unavailable");
    await restarted.stop();
    expect((await post(`/api/fleet/${b}/start`, monarchCookie)).status).toBe(200);
    await until(() => fleet.status(b) === "running");
    expect((await post(`/api/fleet/${b}/reboot`, monarchCookie)).status).toBe(400);

    // Viewing as a courtier: the monarch reads as them, and only reads.
    const me = await (await get(`/api/guilds/${a}/as/${member}/me`, monarchCookie)).json();
    expect(me).toMatchObject({ id: member, role: "courtier", name: "local" });
    expect((await get(`/api/guilds/${a}/as/${member}/tasks`, monarchCookie)).status).toBe(200);
    expect((await post(`/api/guilds/${a}/as/${member}/tasks/same/cancel`, monarchCookie)).status).toBe(403);
    const head = await fetch(`${panel.url.origin}/api/guilds/${a}/as/${member}/me`, { method: "HEAD", headers: { cookie: monarchCookie } });
    expect(head.status).toBe(403);
    expect((await get(`/api/guilds/${b}/as/${member}/tasks`, monarchCookie)).status).toBe(403); // not in that court
    expect((await get(`/api/guilds/${a}/as/${monarch}/me`, courtierCookie)).status).toBe(403); // a courtier can't
  } finally {
    await close();
  }
}, 15000);

test("the public dashboard keeps internal errors private when a worker disappears mid-request", async () => {
  const { fleet, panel, login, close } = await twoGuilds();
  try {
    const headers = { cookie: await login("monarch") };
    const get = (path: string) => fetch(panel.url.origin + path, { headers });
    expect((await get("/api")).status).toBe(404);
    const i = fleet.instances.get(a)!;
    i.permits = async () => true;
    i.url = () => {
      throw Error("private worker details");
    };
    const down = await get(`/api/guilds/${a}/tasks`);
    expect(down.status).toBe(503);
    expect(down.headers.get("cache-control")).toBe("no-store");
    expect(await down.json()).toEqual({ error: "Server worker unavailable." });
    fleet.overview = async () => {
      throw Error("private database details");
    };
    const failed = await get("/api/fleet/overview");
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Dashboard request failed." });
  } finally {
    await close();
  }
}, 15000);

test("gateway events respect crash backoff and a disconnected shard cannot restart a worker", async () => {
  const { client, fleet, close } = await twoGuilds();
  try {
    const first = fleet.instances.get(a)!;
    const guild = first.guild;
    first.worker.onmessage!(new MessageEvent("message", { data: { kind: "failed", error: "test failure" } }));
    expect(fleet.status(a)).toBe("crashed");
    client.emit(Events.GuildAvailable, guild);
    expect(fleet.status(a)).toBe("crashed");
    await fleet.startWorker(guild);
    await until(() => fleet.status(a) === "running");
    expect(fleet.instances.get(a)).not.toBe(first);

    client.emit(Events.ShardDisconnect, { code: 1000, reason: "", wasClean: true }, 0);
    await fleet.startWorker(guild);
    expect(fleet.status(a)).toBe("unavailable");
    client.emit(Events.ShardResume, 0, 0);
    await until(() => fleet.status(a) === "running");
  } finally {
    await close();
  }
}, 15000);
