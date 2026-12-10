import type { Database } from "bun:sqlite";
import type { Client, Guild, GuildMember, Message, TextBasedChannel } from "discord.js";
import * as discord from "discord.js";
import { type AskOptions, type Attribution, type Claude, usageRecorder } from "../ai/index.ts";
import { CourtierForbiddenError, courtierDb, fixedRequester, isCourtier, type Requester, taskPermission } from "../court/index.ts";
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

/**
 * The ctx code gets. Who it acts for is its own frozen copy of the requester, read once here, and every check ctx makes
 * later (what a courtier may cancel) uses that copy: nothing code can reach changes them. Its task and kv controls are
 * frozen too. (ctx itself isn't: code may keep its own things on it, and Herald never
 * reads it back to decide anything.)
 */
export async function buildCtx(input: CtxInput): Promise<HeraldCtx> {
  const { client, store, guild } = input;
  const requester = fixedRequester(input.requester);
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
    kv: Object.freeze({
      get: <T>(key: string) => store.kvGet<T>(key),
      set: (key: string, value: unknown) => store.kvSet(key, value),
      delete: (key: string) => store.kvDelete(key),
    }),
    tasks: inServer(input.tasks, guild?.id),
    persona: (face) => input.personas.as(face),
    requester,
  };
  return isCourtier(requester) ? restrictForCourtier(ctx, ctx.tasks, requester) : ctx;
}

/** Task controls whose list, and what they can peek at, are only the tasks of server `guildId`. */
function inServer(tasks: TaskApi, guildId: string | undefined): TaskApi {
  return Object.freeze({
    list: () => tasks.list(guildId),
    peek: (id: string) => tasks.peek(id, guildId),
    ownerOf: (id: string) => tasks.ownerOf(id),
    cancel: (id: string) => tasks.cancel(id),
  });
}

/** The key a courtier's `key` is stored under in the kv store: their own, behind their id. */
function courtierKey(courtierId: string, key: string): string {
  return `${courtierId}:${key}`;
}

/**
 * A courtier's kv store: what they set or delete is their own key (courtierKey), so they never touch anyone else's; what
 * they get is their own key if they have it, else the key as given, so anyone's can be read by its full name.
 */
function courtierKv(kv: HeraldCtx["kv"], courtierId: string): HeraldCtx["kv"] {
  const own = (key: string) => courtierKey(courtierId, key);
  return Object.freeze<HeraldCtx["kv"]>({
    get: <T>(key: string) => {
      const mine = kv.get<T>(own(key));
      return mine !== undefined ? mine : kv.get<T>(key);
    },
    set: (key, value) => kv.set(own(key), value),
    delete: (key) => kv.delete(own(key)),
  });
}

/**
 * A courtier's code gets a guarded database, a kv store of its own keys (courtierKv), and can cancel only its own tasks.
 * `requester` is ctx's frozen copy, so what it may cancel is decided by who it was built for.
 */
function restrictForCourtier(ctx: HeraldCtx, tasks: TaskApi, requester: Readonly<Requester>): HeraldCtx {
  return {
    ...ctx,
    db: courtierDb(ctx.db),
    kv: courtierKv(ctx.kv, requester.id),
    tasks: Object.freeze({
      list: () => tasks.list(),
      peek: (id: string) => tasks.peek(id),
      ownerOf: (id: string) => tasks.ownerOf(id),
      cancel: (id: string) => {
        if (taskPermission(tasks, id, requester) !== "ok") throw new CourtierForbiddenError("cancelling someone else's task");
        return tasks.cancel(id);
      },
    }),
  };
}
