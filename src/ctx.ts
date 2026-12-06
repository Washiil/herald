import * as discord from "discord.js";
import type { Client, Guild, GuildMember, TextBasedChannel, Message } from "discord.js";
import type { Database } from "bun:sqlite";
import { ask, type AskOptions } from "./ai.ts";
import { cancelPermission, CourtierForbiddenError, courtierDb, isCourtier, type Requester } from "./court/index.ts";
import { memberFinder, type MemberFinder } from "./discord/members.ts";
import { fetchMessages } from "./discord/messages.ts";
import type { Store } from "./db/index.ts";
import { usageRecorder, type Attribution } from "./usage.ts";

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
  findMember: MemberFinder;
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

/** A ctx.ai that records its token usage against `attribution`. */
export function trackedAi(store: Store, attribution: Attribution): HeraldCtx["ai"] {
  const onUsage = usageRecorder(store, "ai", attribution);
  return (prompt, opts) => ask(prompt, opts, onUsage);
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
    findMember: memberFinder(guild),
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
  return isCourtier(input.requester) ? restrictForCourtier(ctx, input.tasks, input.requester) : ctx;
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
        if (cancelPermission(tasks, id, requester) !== "ok") throw new CourtierForbiddenError("cancelling someone else's task");
        return tasks.cancel(id);
      },
    },
  };
}
