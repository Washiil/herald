/** A Herald with a real in-memory database and a fake Discord client, behind a real admin server: for the admin tests. */
import { EventEmitter } from "node:events";
import { Collection } from "discord.js";
import { Herald } from "../bot/herald.ts";
import { openDb, Store } from "../db/index.ts";
import { bus, type EventType, type HeraldEvents } from "../util/events.ts";
import { type AdminServer, startAdmin } from "./server.ts";

export const TOKEN = "a-long-enough-admin-token-for-tests";
export const MONARCH = "100000000000000001";
export const GENERAL = { id: "400000000000000004", name: "general" };

export interface Fixture {
  store: Store;
  herald: Herald;
  /** The fake client: emit Discord events on it. */
  client: any;
  admin: AdminServer;
  /** The session cookie, for raw fetches. */
  cookie: string;
  /** Calls the API with the session cookie (and a JSON content-type). */
  call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; data: T }>;
  get<T>(path: string): Promise<T>;
  /** Pauses the tasks and stops the server. */
  stop(): Promise<void>;
}

export async function startFixture(): Promise<Fixture> {
  const store = new Store(openDb(":memory:"));
  const guild = {
    id: "g1",
    channels: { cache: new Collection([[GENERAL.id, GENERAL]]) },
    members: { fetch: async () => Promise.reject(new Error("Unknown Member")) },
  };
  const client = Object.assign(new EventEmitter(), {
    user: { id: "999" },
    isReady: () => true,
    ws: { ping: 42 },
    guilds: { cache: new Collection([["g1", guild]]) },
    channels: { cache: new Collection(), fetch: async () => null },
    users: { cache: new Collection([[MONARCH, { username: "queen" }]]) },
  }) as any;
  const herald = new Herald({ client, store, monarchId: MONARCH, agent: {} as any });
  const admin = startAdmin(herald, { host: "127.0.0.1", port: 0, token: TOKEN, staticDir: "/nonexistent" });
  const login = await fetch(`${admin.url}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: TOKEN }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;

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
    call,
    get: async <T>(path: string) => (await call<T>(path)).data,
    stop: async () => {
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
