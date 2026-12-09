/** A Herald with a real in-memory database and a fake Discord client, behind a real admin server: for the admin tests. */
import { EventEmitter } from "node:events";
import Anthropic from "@anthropic-ai/sdk";
import { Collection } from "discord.js";
import { Claude } from "../ai/index.ts";
import { Herald } from "../bot/herald.ts";
import type { DiscordLogin } from "../config/index.ts";
import { openDb, Store } from "../db/index.ts";
import { bus, type EventType, type HeraldEvents } from "../util/events.ts";
import type { Fetch } from "./oauth.ts";
import { type AdminServer, startAdmin } from "./server.ts";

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
  /** The monarch's session cookie (from logging in with the token), for raw fetches. */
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
    agent: { claude: opts.claude ?? new Claude("claude-opus-5-5", "medium", {} as Anthropic), systemPrompt: "" },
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
  const login = await fetch(`${admin.url}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: TOKEN }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const cookieFor = (userId: string) =>
    admin.auth.signIn({ id: userId, name: userId, avatar: null }, new Request(admin.url)).split(";")[0]!;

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

/** A reply from the fake Claude: content blocks and why it stopped. */
export interface FakeReply {
  content: unknown[];
  stop_reason?: string;
  /** For a streamed reply: how long each few characters of text take to arrive, in ms. */
  pace?: number;
}

/** The fake usage of every reply. */
const FAKE_USAGE = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
/** How many characters of text each streamed piece carries. */
const PIECE_CHARS = 8;

/**
 * A reply as the API streams it (server-sent events): its text in small pieces, `pace` ms apart, the output count at the
 * end. Hanging up (`signal`) breaks the stream off, as a dropped connection does.
 */
function streamed(message: any, { pace = 0 }: FakeReply, signal?: AbortSignal): Response {
  const events: object[] = [
    { type: "message_start", message: { ...message, content: [], stop_reason: null, usage: { ...FAKE_USAGE, output_tokens: 1 } } },
  ];
  message.content.forEach((block: any, index: number) => {
    if (block.type !== "text") {
      events.push({ type: "content_block_start", index, content_block: block }, { type: "content_block_stop", index });
      return;
    }
    events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
    for (let i = 0; i < block.text.length; i += PIECE_CHARS) {
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text.slice(i, i + PIECE_CHARS) } });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push(
    {
      type: "message_delta",
      delta: { stop_reason: message.stop_reason, stop_sequence: null },
      usage: { output_tokens: FAKE_USAGE.output_tokens },
    },
    { type: "message_stop" },
  );
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const event = events.shift();
      if (!event) return controller.close();
      if (pace) await Bun.sleep(pace);
      if (signal?.aborted) return controller.error(new DOMException("The operation was aborted.", "AbortError"));
      controller.enqueue(encoder.encode(`event: ${(event as any).type}\ndata: ${JSON.stringify(event)}\n\n`));
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * A real Claude connection whose API calls never leave the process: each request body is kept, and
 * `reply` answers it (`n` counts from 0), streamed when the request asks. Goes through the real SDK, tool runner included.
 */
export function fakeClaude(reply: (body: any, n: number) => FakeReply): { claude: Claude; bodies: any[] } {
  const bodies: any[] = [];
  const fetch = async (_url: unknown, init: { body: string; signal?: AbortSignal }) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const answer = reply(body, bodies.length - 1);
    const { content, stop_reason = "end_turn" } = answer;
    const message = {
      id: `msg_${bodies.length}`,
      type: "message",
      role: "assistant",
      model: body.model,
      content,
      stop_reason,
      stop_sequence: null,
      usage: FAKE_USAGE,
    };
    if (body.stream) return streamed(message, answer, init.signal);
    return new Response(JSON.stringify(message), { headers: { "content-type": "application/json" } });
  };
  const api = new Anthropic({ apiKey: "test", maxRetries: 0, fetch: fetch as any });
  return { claude: new Claude("claude-opus-5-5", "medium", api), bodies };
}

export const text = (t: string) => ({ type: "text", text: t });
export const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
