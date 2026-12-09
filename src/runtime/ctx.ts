import type { Database } from "bun:sqlite";
import type { Client, Guild, GuildMember, Message, TextBasedChannel } from "discord.js";
import * as discord from "discord.js";
import { type AskOptions, type Attribution, type Claude, usageRecorder } from "../ai/index.ts";
import { CourtierForbiddenError, courtierDb, isCourtier, type Requester, taskPermission } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import { allMembers, type MemberFinder, memberFinder } from "../discord/members.ts";
import { fetchMessages } from "../discord/messages.ts";
import type { Persona, PersonaFace, Personas } from "../discord/personas.ts";
import type { TaskApi } from "./tasks/index.ts";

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
  /** Every member of ctx.guild, without hitting Discord's rate limit on repeated full fetches. */
  allMembers(): Promise<discord.Collection<string, GuildMember>>;
  ai(prompt: string, opts?: AskOptions): Promise<string>;
  fetchMessages: typeof fetchMessages;
  sleep(ms: number): Promise<void>;
  db: Database;
  kv: { get<T = unknown>(key: string): T | undefined; set(key: string, value: unknown): void; delete(key: string): void };
  tasks: TaskApi;
  /** A character Herald posts as, under its own name and avatar (see discord/personas.ts). Courtiers may use it too. */
  persona(face: PersonaFace): Persona;
}

export interface CtxInput {
  client: Client;
  claude: Claude;
  store: Store;
  monarchId: string;
  tasks: TaskApi;
  /** Herald's personas, shared by every ctx so each channel's webhook is found once. */
  personas: Personas;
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
export function trackedAi(claude: Claude, store: Store, attribution: Attribution): HeraldCtx["ai"] {
  const onUsage = usageRecorder(store, "ai", attribution);
  return (prompt, opts) => claude.ask(prompt, opts, onUsage);
}

/** The same ctx, with ctx.ai spend charged to a task instead of the decree that created it. */
export function forTask(ctx: HeraldCtx, taskId: string, { claude, store }: Pick<CtxInput, "claude" | "store">): HeraldCtx {
  return { ...ctx, ai: trackedAi(claude, store, { taskId }) };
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
    allMembers: async () => (guild ? allMembers(guild) : new discord.Collection()),
    ai: trackedAi(input.claude, store, input.attribution ?? {}),
    fetchMessages,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    db: store.db,
    kv: {
      get: (key) => store.kvGet(key),
      set: (key, value) => store.kvSet(key, value),
      delete: (key) => store.kvDelete(key),
    },
    tasks: inServer(input.tasks, guild?.id),
    persona: (face) => input.personas.as(face),
    requester: input.requester,
    args: input.args ?? "",
  };
  return isCourtier(input.requester) ? restrictForCourtier(ctx, ctx.tasks, input.requester) : ctx;
}

/** Task controls whose list shows only the tasks of server `guildId`. */
function inServer(tasks: TaskApi, guildId: string | undefined): TaskApi {
  return { list: () => tasks.list(guildId), ownerOf: (id) => tasks.ownerOf(id), cancel: (id) => tasks.cancel(id) };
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
        if (taskPermission(tasks, id, requester) !== "ok") throw new CourtierForbiddenError("cancelling someone else's task");
        return tasks.cancel(id);
      },
    },
  };
}
