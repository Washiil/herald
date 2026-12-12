/** A Herald with a real in-memory database and a fake Discord client, behind a real admin server: for the admin tests. */
import { EventEmitter } from "node:events";
import type Anthropic from "@anthropic-ai/sdk";
import { Collection } from "discord.js";
import { Claude } from "../ai/index.ts";
import { Herald } from "../bot/herald.ts";
import type { DiscordLogin } from "../config/index.ts";
import { openDb, Store } from "../db/index.ts";
import { bus, type EventType, type HeraldEvents } from "../util/events.ts";
import type { Fetch } from "./oauth.ts";
import { type AdminServer, startAdmin } from "./server.ts";

export { type FakeReply, fakeClaude, text, toolUse } from "../ai/fake-claude.ts";

export const TOKEN = "a-long-enough-admin-token-for-tests";
export const MONARCH = "100000000000000001";
/** In the court from the start, as Colden. */
export const COURTIER = "200000000000000002";
export const GENERAL = { id: "400000000000000004", name: "general" };

export interface Fixture {
  store: Store;
  herald: Herald;
  /** The fake client: emit Discord events on it. */
  client: any;
  admin: AdminServer;
  /** The monarch's session cookie (created directly for Discord fixtures), for raw fetches. */
  cookie: string;
  /** A session cookie for `userId`, signed in as anyone is (what they may do is still looked up on every request). */
  cookieFor(userId: string): string;
  /** Calls the API with the session cookie (and a JSON content-type). */
  call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; data: T }>;
  get<T>(path: string): Promise<T>;
  /** Pauses the tasks and stops the server. */
  stop(): Promise<void>;
}

/** A Herald on a real database (in memory unless `dbPath`) and a fake Discord client, with COURTIER in the court. */
export function fixtureHerald(opts: { dbPath?: string; claude?: Claude } = {}) {
  const store = new Store(openDb(opts.dbPath ?? ":memory:"));
  store.addCourtier(COURTIER, "Colden");
  const guild = {
    id: "g1",
    name: "Kingdom",
    iconURL: () => null,
    channels: { cache: new Collection([[GENERAL.id, GENERAL]]) },
    members: { fetch: async () => Promise.reject(new Error("Unknown Member")) },
  };
  const client = Object.assign(new EventEmitter(), {
    user: { id: "999", displayName: "Herald", avatarURL: () => "https://cdn.example/herald.png" },
    isReady: () => true,
    ws: { ping: 42 },
    guilds: { cache: new Collection([["g1", guild]]) },
    channels: { cache: new Collection(), fetch: async () => null },
    users: { cache: new Collection([[MONARCH, { username: "queen", displayAvatarURL: () => "https://cdn.example/queen.png" }]]) },
  }) as any;
  const herald = new Herald({
    client,
    store,
    monarchId: MONARCH,
    agent: { claude: opts.claude ?? new Claude("claude-opus-5-5", "medium", {} as Anthropic), systemPrompt: "", monarchPrompt: "" },
  });
  return { store, client, herald };
}

/**
 * `dbPath` for a file database (the AI's SQL process needs one); `claude` for a fake Claude; `discord` to turn Discord login
 * on, and `fetchDiscord` to answer for Discord.
 */
export async function startFixture(
  opts: { dbPath?: string; claude?: Claude; discord?: DiscordLogin; fetchDiscord?: Fetch } = {},
): Promise<Fixture> {
  const dbPath = opts.dbPath ?? ":memory:";
  const { store, client, herald } = fixtureHerald({ dbPath, claude: opts.claude });
  const admin = startAdmin(herald, {
    host: "127.0.0.1",
    port: 0,
    token: TOKEN,
    staticDir: "/nonexistent",
    dbPath,
    discord: opts.discord,
    fetchDiscord: opts.fetchDiscord,
  });
  const login = opts.discord
    ? null
    : await fetch(`${admin.url}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: TOKEN }),
      });
  const cookieFor = (userId: string) =>
    admin.auth.signIn({ id: userId, name: userId, avatar: null }, new Request(admin.url)).split(";")[0]!;

  const cookie = login ? login.headers.get("set-cookie")!.split(";")[0]! : cookieFor(MONARCH);
  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}) {
    const res = await fetch(admin.url + path, {
      method: init.method ?? "GET",
      headers: { cookie, "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { status: res.status, data: (await res.json()) as T };
  }
  return {
    store,
    herald,
    client,
    admin,
    cookie,
    cookieFor,
    call,
    get: async <T>(path: string) => (await call<T>(path)).data,
    stop: async () => {
      herald.statuses.stop();
      herald.tasks.pauseAll();
      await admin.stop();
    },
  };
}

/** The next `type` event on the bus that `match` accepts. */
export function nextEvent<K extends EventType>(type: K, match: (e: HeraldEvents[K]) => boolean): Promise<HeraldEvents[K]> {
  return new Promise((resolve) => {
    const off = bus.on(type, (e) => {
      if (!match(e)) return;
      off();
      resolve(e);
    });
  });
}
