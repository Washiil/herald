import type { Database } from "bun:sqlite";
import type { Client, Guild, GuildMember, Message, TextBasedChannel } from "discord.js";
import * as discord from "discord.js";
import { type AskOptions, type Attribution, type Claude, usageRecorder } from "../ai/index.ts";
import { CourtierForbiddenError, courtierDb, fixedRequester, isCourtier, type Requester, taskPermission } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import { allMembers, type MemberFinder, memberFinder } from "../discord/members.ts";
import { fetchMessages } from "../discord/messages.ts";
import type { Persona, PersonaFace, Personas } from "../discord/personas.ts";
import type { EndStatus } from "../util/outcome.ts";
import { idOf } from "../util/snowflake.ts";
import { type NoteView, notesView } from "./memory.ts";
import { type Statuses, type StatusView, statusMs, statusName, userIdOf } from "./statuses.ts";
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
  /** Statuses on ctx.guild's members (see runtime/statuses.ts). Anyone's code may set or clear anyone's. */
  status: StatusControls;
  /**
   * Issues a decree, as if `as` had typed it, and resolves when it ends (see bot/task-decrees.ts). Only a task's own
   * handlers and timers may: anywhere else (a decree's code, a task's setup) it throws.
   */
  decree(text: string, options?: DecreeOptions): Promise<DecreeResult>;
  /** The notes Herald keeps on people (see runtime/memory.ts): code may read anyone's, and never write one. */
  memory: MemoryControls;
}

/** ctx.memory: what code may do with the notes Herald keeps on people, which is read them. */
export interface MemoryControls {
  /** A person's notes, the most recent first. `member` is a GuildMember, a User or a user id. */
  of(member: unknown): readonly Readonly<NoteView>[];
}

/** What ctx.decree takes besides its text; each is read once, as an id. */
export interface DecreeOptions {
  /** Who it runs as: a GuildMember, a User or a user id in the court. Left out, the task's owner. */
  as?: unknown;
  /** The message it's about: Herald reacts on it, and it's the decree's ctx.message. */
  message?: unknown;
  /** The channel it acts in, without a message: a channel or its id. Left out, the task's own channel. */
  channel?: unknown;
}

/** How a decree a task issued ended: as a typed one does, with the report's note, and its command row. */
export interface DecreeResult {
  status: EndStatus;
  note: string;
  commandId: number;
}

/** ctx.decree in every ctx but a task's own (forTask): a decree's code can't issue a decree. */
const noDecree: HeraldCtx["decree"] = async () => {
  throw new Error("A decree can't issue a decree: ctx.decree works only in a task's handlers and timers.");
};

/** ctx.status: what code may do with statuses, in its own server. `member` is a GuildMember, a User or a user id. */
export interface StatusControls {
  /** Puts a status on a member, for `for` ms (at least 1000) or until cleared; setting it again changes only when it ends. */
  set(member: unknown, name: string, opts?: { for?: number }): void;
  /** Takes a status off a member; whether they had it. */
  clear(member: unknown, name: string): boolean;
  has(member: unknown, name: string): boolean;
  list(member: unknown): StatusView[];
  /** The user ids that have a status. */
  who(name: string): string[];
}

export interface CtxInput {
  client: Client;
  claude: Claude;
  store: Store;
  monarchId: string;
  tasks: TaskApi;
  /** Herald's personas, shared by every ctx so each channel's webhook is found once. */
  personas: Personas;
  statuses: Statuses;
  requester: Requester;
  guild: Guild | null;
  channel: TextBasedChannel | null;
  message?: Message | null;
  /** What ctx.ai spend is charged to in the usage table. */
  attribution?: Attribution;
}

/** A ctx.ai that records its token usage against `attribution`. */
function trackedAi(claude: Claude, store: Store, attribution: Attribution): HeraldCtx["ai"] {
  const onUsage = usageRecorder(store, "ai", attribution);
  return (prompt, opts) => claude.ask(prompt, opts, { onUsage });
}

/**
 * The same ctx for a task's code: ctx.ai spend charged to the task instead of the decree that created it, and the task's
 * own ctx.decree (`decree`), never one the ctx it's made from held.
 */
export function forTask(
  ctx: HeraldCtx,
  taskId: string,
  { claude, store, decree }: Pick<CtxInput, "claude" | "store"> & { decree: HeraldCtx["decree"] },
): HeraldCtx {
  return { ...ctx, ai: trackedAi(claude, store, { taskId }), decree };
}

/**
 * The ctx code gets. Who it acts for is its own frozen copy of the requester, read once here, and every check ctx makes
 * later (what a courtier may cancel, whose code set a status) uses that copy: nothing code can reach changes them. Its
 * task, kv, status and memory controls are frozen too. (ctx itself isn't: code may keep its own things on it, and Herald
 * never reads it back to decide anything.)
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
    status: statusControls(input.statuses, guild?.id ?? null, requester.id),
    decree: noDecree,
    // Read only, and the same for everyone: `member` is read once here, and what's handed back is a fresh, frozen copy.
    memory: Object.freeze<MemoryControls>({
      of: (member) => notesView(store, idOf(member, "ctx.memory.of takes a member, a user or a user id.")),
    }),
    requester,
  };
  return isCourtier(requester) ? restrictForCourtier(ctx) : { ...ctx, db: courtierDb(ctx.db, true) };
}

/**
 * ctx.status for code acting for `requester` in server `guildId`. Every argument is read and checked here, as the caller,
 * and only plain strings and numbers go on to be stored or announced. Without a server, each call throws.
 */
function statusControls(statuses: Statuses, guildId: string | null, byUser: string): StatusControls {
  const server = () => {
    if (guildId) return guildId;
    throw new Error("ctx.status works on a server's members, and this code has no server (ctx.guild is null).");
  };
  return Object.freeze<StatusControls>({
    set: (member, name, opts) => statuses.set(server(), userIdOf(member), statusName(name), statusMs(opts), byUser),
    clear: (member, name) => statuses.clear(server(), userIdOf(member), statusName(name)),
    has: (member, name) => statuses.has(server(), userIdOf(member), statusName(name)),
    list: (member) => statuses.list(server(), userIdOf(member)),
    who: (name) => statuses.who(server(), statusName(name)),
  });
}

/** Task controls that see only the tasks of server `guildId`: another server's task is as if it didn't exist. */
function inServer(tasks: TaskApi, guildId: string | undefined): TaskApi {
  const ownerOf = (id: string) => tasks.ownerOf(id, guildId);
  return Object.freeze({
    list: () => tasks.list(guildId),
    peek: (id: string) => tasks.peek(id, guildId),
    ownerOf,
    cancel: (id: string) => ownerOf(id) !== undefined && tasks.cancel(id),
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
 * A courtier's code gets a guarded database, a kv store of its own keys (courtierKv), and can cancel only its own tasks
 * (one that doesn't exist isn't cancelled, as for the monarch). ctx.requester is ctx's frozen copy, so what it may cancel
 * is decided by who it was built for.
 */
function restrictForCourtier(ctx: HeraldCtx): HeraldCtx {
  const { tasks, requester } = ctx;
  return {
    ...ctx,
    db: courtierDb(ctx.db),
    kv: courtierKv(ctx.kv, requester.id),
    tasks: Object.freeze({
      ...tasks,
      cancel: (id: string) => {
        if (taskPermission(tasks, id, requester) === "not-yours") throw new CourtierForbiddenError("cancelling someone else's task");
        return tasks.cancel(id);
      },
    }),
  };
}
