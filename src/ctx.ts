import * as discord from "discord.js";
import type { Client, Guild, GuildMember, TextBasedChannel, Message } from "discord.js";
import type { Database } from "bun:sqlite";
import { ask, type AskOptions } from "./ai.ts";
import { CourtierForbiddenError, courtierDb, type Requester } from "./court.ts";
import type { Store } from "./db.ts";
import { usageFields } from "./pricing.ts";

export interface TaskApi {
  list(): { id: string; description: string }[];
  cancel(id: string): boolean;
  /** The courtier who owns a task (null for the monarch's), or undefined if there's no such task. */
  ownerOf(id: string): string | null | undefined;
}

/** Everything generated code can reach, passed in as `ctx`. */
export interface HeraldCtx {
  client: Client;
  guild: Guild | null;
  channel: TextBasedChannel | null;
  message: Message | null;
  monarch: GuildMember | null;
  /** Who gave this decree or created this task: the monarch or a courtier. */
  requester: Requester;
  /** When an order is cast: the words after its name ("summary 6 hours" → "6 hours"). Otherwise "". */
  args: string;
  discord: typeof discord;
  findMember(query: string): Promise<GuildMember[]>;
  ai(prompt: string, opts?: AskOptions): Promise<string>;
  fetchMessages(channel: TextBasedChannel, opts?: { since?: Date | number; limit?: number }): Promise<Message[]>;
  sleep(ms: number): Promise<void>;
  db: Database;
  kv: { get<T = unknown>(key: string): T | undefined; set(key: string, value: unknown): void; delete(key: string): void };
  tasks: TaskApi;
}

export interface CtxInput {
  client: Client;
  store: Store;
  monarchId: string;
  tasks: TaskApi;
  requester: Requester;
  guild: Guild | null;
  channel: TextBasedChannel | null;
  message?: Message | null;
  /** Words after an order's name when an order is cast. */
  args?: string;
  /** What ctx.ai spend is charged to in the usage table. */
  attribution?: Attribution;
}

export interface Attribution {
  commandId?: number | null;
  taskId?: string | null;
}

/** A ctx.ai that records its token usage against `attribution`. */
export function trackedAi(store: Store, attribution: Attribution): HeraldCtx["ai"] {
  return (prompt, opts) =>
    ask(prompt, opts, (model, usage) => store.recordUsage({ source: "ai", ...attribution, ...usageFields(model, usage) }));
}

/** The same ctx, with ctx.ai spend charged to a task instead of the decree that created it. */
export function forTask(ctx: HeraldCtx, store: Store, taskId: string): HeraldCtx {
  return { ...ctx, ai: trackedAi(store, { taskId }) };
}

export async function buildCtx(input: CtxInput): Promise<HeraldCtx> {
  const { client, store, guild } = input;
  const monarch = guild ? await guild.members.fetch(input.monarchId).catch(() => null) : null;
  const ctx: HeraldCtx = {
    client,
    guild,
    channel: input.channel,
    message: input.message ?? null,
    monarch,
    discord,
    findMember: (query) => (guild ? findMember(guild, query) : Promise.resolve([])),
    ai: trackedAi(store, input.attribution ?? {}),
    fetchMessages,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    db: store.db,
    kv: {
      get: (key) => store.kvGet(key),
      set: (key, value) => store.kvSet(key, value),
      delete: (key) => store.kvDelete(key),
    },
    tasks: input.tasks,
    requester: input.requester,
    args: input.args ?? "",
  };
  return input.requester.role === "courtier" ? restrictForCourtier(ctx, input.tasks, input.requester) : ctx;
}

/** A courtier's code gets a guarded database, a read-only kv store, and can cancel only its own tasks. */
function restrictForCourtier(ctx: HeraldCtx, tasks: TaskApi, requester: Requester): HeraldCtx {
  const denied = (what: string) => () => {
    throw new CourtierForbiddenError(what);
  };
  return {
    ...ctx,
    db: courtierDb(ctx.db),
    kv: { get: ctx.kv.get, set: denied("writing to the kv store"), delete: denied("deleting from the kv store") },
    tasks: {
      list: () => tasks.list(),
      ownerOf: (id) => tasks.ownerOf(id),
      cancel: (id) => {
        if (tasks.ownerOf(id) !== requester.id) throw new CourtierForbiddenError("cancelling someone else's task");
        return tasks.cancel(id);
      },
    },
  };
}

/** Fuzzy member lookup by id, mention, username, global name or nickname. Best matches first. */
export async function findMember(guild: Guild, query: string): Promise<GuildMember[]> {
  const q = query.trim().toLowerCase().replace(/^@/, "");
  const id = q.match(/^<@!?(\d+)>$/)?.[1] ?? (/^\d{15,}$/.test(q) ? q : null);
  if (id) {
    const m = await guild.members.fetch(id).catch(() => null);
    return m ? [m] : [];
  }
  const members = await guild.members.fetch();
  const scored: { m: GuildMember; score: number }[] = [];
  for (const m of members.values()) {
    const names = [m.user.username, m.user.globalName, m.nickname, m.displayName]
      .filter((n): n is string => !!n)
      .map((n) => n.toLowerCase());
    let score = 0;
    for (const n of names) {
      if (n === q) score = Math.max(score, 100);
      else if (n.startsWith(q)) score = Math.max(score, 60);
      else if (n.includes(q)) score = Math.max(score, 40);
    }
    if (score) scored.push({ m, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 5).map((s) => s.m);
}

/** Pages back through a channel's history. Returns messages oldest-first. */
export async function fetchMessages(
  channel: TextBasedChannel,
  opts: { since?: Date | number; limit?: number } = {},
): Promise<Message[]> {
  const since = opts.since === undefined ? 0 : +opts.since;
  const limit = opts.limit ?? (opts.since === undefined ? 100 : 2000);
  const out: Message[] = [];
  let before: string | undefined;
  while (out.length < limit) {
    const page = await channel.messages.fetch({ limit: Math.min(100, limit - out.length), ...(before ? { before } : {}) });
    if (page.size === 0) break;
    for (const m of page.values()) {
      if (m.createdTimestamp < since) return out.reverse();
      out.push(m);
    }
    before = page.last()!.id;
  }
  return out.reverse();
}
