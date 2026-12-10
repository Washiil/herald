/**
 * Statuses code puts on members (ctx.status): a name on a member in one server ("infected", "muted-by-the-jester", a
 * cooldown), until it's cleared or its time is up. A status does nothing itself; tasks give it meaning, hearing each one
 * begin and end as Herald's own events, herald:status.start and herald:status.end, in its server. Anyone's code may set or
 * clear anyone's. This class owns their timing: one timer, to the next expiry, set again whenever a status is set or
 * cleared. A status whose time is up counts as gone at once, before its end is announced.
 */
import type { StatusRow, Store } from "../db/index.ts";
import { workScope } from "../util/log.ts";
import { beginChain, currentChain } from "./tasks/chain.ts";
import { scheduleAt } from "./tasks/schedule.ts";

/**
 * The shortest and longest a status may last, in ms: a shorter or longer one lasts that long (the shortest as task.every's
 * period does). The longest keeps when it ends a real date, so it reads as one wherever it's shown.
 */
const MIN_STATUS_MS = 1000;
const MAX_STATUS_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const NAME = /^[a-z0-9_-]{1,32}$/;
/** A Discord user id, as a member, a user or an id gives it. */
const USER_ID = /^\d{15,25}$/;

/** A status as code sees it: its name, when it began, and when it ends (null if only clearing ends it). */
export interface StatusView {
  name: string;
  since: number;
  until: number | null;
}

/** Why a status ended, as its herald:status.end event says. */
type StatusEnd = "cleared" | "expired";

export interface StatusDeps {
  store: Store;
  /** Sends Herald's own event "herald:<name>" to a server's tasks (TaskManager.emitHerald). */
  announce(name: string, payload: unknown, guildId: string): void;
  /** Runs Herald's own code outside whoever is acting (as TaskManagerDeps.outside): an expiry is no one's doing. */
  outside?: <T>(fn: () => T) => T;
}

/** A user id from what code gave for a member (a GuildMember, a User or an id), read once: throws if it isn't one. */
export function userIdOf(member: unknown): string {
  const id =
    typeof member === "string" ? member : typeof member === "object" && member !== null ? (member as { id?: unknown }).id : undefined;
  if (typeof id === "string" && USER_ID.test(id)) return id;
  throw new Error("ctx.status takes a member, a user or a user id.");
}

/** Whether `name` is a status's name: 1 to 32 lowercase letters, digits, "-" or "_". */
export function isStatusName(name: unknown): name is string {
  return typeof name === "string" && NAME.test(name);
}

/** A status's name, checked: throws unless it's one (isStatusName). */
export function statusName(name: unknown): string {
  if (isStatusName(name)) return name;
  throw new Error(
    `A status's name is 1 to 32 lowercase letters, digits, "-" or "_": got ${typeof name === "string" ? JSON.stringify(name) : typeof name}.`,
  );
}

/**
 * How long a status set with `opts` lasts, in whole ms (null: until it's cleared), read once. `for` must be a finite
 * number; it's rounded, and kept between MIN_STATUS_MS and MAX_STATUS_MS. Anything else throws.
 */
export function statusMs(opts: unknown): number | null {
  if (opts === undefined || opts === null) return null;
  if (typeof opts !== "object") throw new Error("ctx.status.set's options are an object: { for: ms }.");
  const ms: unknown = (opts as { for?: unknown }).for;
  if (ms === undefined) return null;
  if (typeof ms !== "number" || !Number.isFinite(ms)) throw new Error("ctx.status.set's `for` is a number of ms.");
  return Math.min(MAX_STATUS_MS, Math.max(MIN_STATUS_MS, Math.round(ms)));
}

const view = (row: StatusRow): StatusView => ({ name: row.name, since: row.set_at, until: row.expires_at });

export class Statuses {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** When the timer goes off next (null if it isn't set). */
  private armedFor: number | null = null;
  /** Whether it keeps time: from start() (at boot, once tasks are restored) to stop() (at shutdown). */
  private live = false;

  constructor(private readonly deps: StatusDeps) {}

  /**
   * Starts keeping time: ends the statuses whose time ran out while Herald was down, announcing each, and sets the timer.
   * Called at boot once tasks are restored, so they hear it.
   */
  start(): void {
    this.live = true;
    this.expire();
  }

  /** Stops keeping time (at shutdown); statuses keep their times in the database. */
  stop(): void {
    this.live = false;
    this.disarm();
  }

  /**
   * Puts status `name` on member `userId` in server `guildId` for `ms` (null: until cleared), set by `byUser`'s code (and
   * the running task's, if any). If they have it already, only when it ends changes, and its start isn't announced again.
   */
  set(guildId: string, userId: string, name: string, ms: number | null, byUser: string): void {
    const at = Date.now(); // once: what's found due and what's set are judged by the same moment
    this.endIfDue(guildId, userId, name, at); // one whose time is up ends before it begins again
    const until = ms === null ? null : at + ms;
    const fresh = this.deps.store.putStatus({ guildId, userId, name, at, expiresAt: until, byUser, byTask: currentChain().task });
    if (fresh) this.deps.announce("status.start", { userId, status: name, until }, guildId);
    this.arm();
  }

  /** Takes status `name` off a member; whether they had it. */
  clear(guildId: string, userId: string, name: string): boolean {
    const now = Date.now();
    this.endIfDue(guildId, userId, name, now);
    const had = this.deps.store.deleteStatus(guildId, userId, name, now);
    if (had) this.ended(guildId, userId, name, "cleared");
    this.arm();
    return had;
  }

  has(guildId: string, userId: string, name: string): boolean {
    return this.deps.store.statusesOf(guildId, userId).some((s) => s.name === name);
  }

  /** A member's statuses in a server, the oldest first. */
  list(guildId: string, userId: string): StatusView[] {
    return this.deps.store.statusesOf(guildId, userId).map(view);
  }

  /** Who has status `name` in a server, longest held first. */
  who(guildId: string, name: string): string[] {
    return this.deps.store.statusHolders(guildId, name);
  }

  /** The statuses in use in a server, each with how many members have it. */
  inUse(guildId: string): { name: string; members: number }[] {
    return this.deps.store.statusesInUse(guildId);
  }

  /** A user's statuses in every server, with who set each (for the admin panel). */
  ofUser(userId: string): StatusRow[] {
    return this.deps.store.userStatuses(userId);
  }

  private ended(guildId: string, userId: string, name: string, reason: StatusEnd): void {
    this.deps.announce("status.end", { userId, status: name, reason }, guildId);
  }

  /** Ends every status whose time is up, announcing each (see expired), then sets the timer. */
  private expire(): void {
    if (!this.live) return;
    const now = Date.now();
    for (const row of this.deps.store.dueStatuses(now)) this.expired(row, now);
    this.arm();
  }

  /** Ends status `name` on a member if its time is up, as expire would (even before start(): it's about to be set or cleared). */
  private endIfDue(guildId: string, userId: string, name: string, now: number): void {
    this.expired({ guild_id: guildId, user_id: userId, name }, now);
  }

  /**
   * Takes off a status whose time is up and announces its end as Herald's own doing: outside whoever is acting and any
   * task's chain (an expiry starts one afresh), whatever code happens to be running when it's noticed.
   */
  private expired(row: Pick<StatusRow, "guild_id" | "user_id" | "name">, now: number): void {
    if (!this.deps.store.deleteExpiredStatus(row, now)) return;
    const outside = this.deps.outside ?? ((fn) => fn());
    outside(() => workScope.exit(() => beginChain(() => this.ended(row.guild_id, row.user_id, row.name, "expired"))));
  }

  /** Sets the one timer for the next expiry, unless it's set for it already; clears it if nothing will expire. */
  private arm(): void {
    if (!this.live) return;
    const next = this.deps.store.nextStatusExpiry();
    if (next === this.armedFor) return;
    this.disarm();
    if (next === null) return;
    this.armedFor = next;
    scheduleAt(
      next,
      () => {
        this.armedFor = null;
        this.expire();
      },
      this.timers,
    );
  }

  private disarm(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.armedFor = null;
  }
}
