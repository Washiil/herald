import type { TaskOwners } from "../../court/index.ts";
import type { Store, TaskRow } from "../../db/index.ts";
import type { RunResult } from "../sandbox.ts";
import type { PostOrigins } from "./posts.ts";

/** What a task list shows. */
export interface TaskSummary {
  id: string;
  description: string;
  /** The courtier who owns it; null for the monarch's. */
  ownerId: string | null;
  /** The server it belongs to. */
  guildId: string | null;
  /** How many of its runs in a row have failed (running tasks only; it's stopped after 5). */
  failures?: number;
  /** The command phrases it claims (task.command), running tasks only. */
  commands?: string[];
  /** The task and Herald events it listens to ("task:pet.fed"), running tasks only. */
  hears?: string[];
  /** The task events it has sent since it started, the latest few ("task:pet.died"); running tasks only. */
  emits?: string[];
  /** The task.state keys other tasks may read with peek; running tasks only. */
  exposes?: string[];
  /** Whether it hears Herald's own posts ({ herald: true }); running tasks only. */
  hearsHerald?: boolean;
}

/** The task controls generated code gets as ctx.tasks. */
export interface TaskApi extends TaskOwners {
  /** Running tasks: those of one server if `guildId` is given, else all. */
  list(guildId?: string | null): TaskSummary[];
  /**
   * A copy of what a running task (of server `guildId`, if given) exposes of its state; null if none. Generated code
   * always gets one scoped to its own server (ctx.ts).
   */
  peek(id: string, guildId?: string | null): Record<string, unknown> | null;
  /** The courtier who owns an active task (of server `guildId`, if given), null for the monarch's; undefined if none. */
  ownerOf(id: string, guildId?: string | null): string | null | undefined;
  cancel(id: string): boolean;
}

/** Enough of an EventEmitter for tests to pass a fake client. */
export interface Emitter {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
}

/** The `task` object given to task setup code. */
export interface TaskHandle {
  readonly id: string;
  readonly description: string;
  state: Record<string, any>;
  /**
   * Listens to a Discord client event, or on the task bus to a task's ("task:…") or Herald's ("herald:…"). With
   * { herald: true }, a messageCreate listener hears Herald's own posts too (never its own task's).
   */
  on(event: string, handler: (...args: any[]) => unknown, options?: { herald?: boolean }): void;
  /**
   * Answers "@herald <phrase>" in this task's server (see commands.ts): Herald runs `handler` with the discord.js Message
   * that gave the command and what followed the phrase, instead of a decree.
   */
  command(phrase: string, handler: (message: any, rest: string) => unknown): void;
  /** Tells this server's other tasks that something happened: they hear it as "task:<name>" (see bus.ts). */
  emit(name: string, payload?: unknown): void;
  /** Names task.state keys other tasks may read (ctx.tasks.peek), as they're saved. Setup calls it on every start. */
  expose(...keys: string[]): void;
  every(ms: number, fn: () => unknown): void;
  at(when: Date | number, fn: () => unknown): void;
  save(): void;
  done(): void;
}

/** A change to a running task: its new setup code, and optionally a new description and state keys. */
export interface TaskChange {
  code: string;
  description?: string;
  /** Keys to set in task.state before the new setup runs; keys not named keep their values. */
  state?: Record<string, unknown>;
  /** The task whose decree wrote the new code, if one did: the task may then issue no decrees, for good (see TaskRow.written_by_task). */
  writtenByTask?: string | null;
}

/** How an update went: the new setup's result, and whether a failed update put the old code back. */
export interface TaskUpdate {
  result: RunResult;
  rolledBack: boolean;
}

export interface TaskManagerDeps<Ctx> {
  client: Emitter;
  store: Store;
  /** The bot's own user id, so a task never reacts to the bot's own actions. */
  botId: () => string | undefined;
  /**
   * Whether a webhook is one of Herald's (its personas post through them), so a task never reacts to their posts either.
   * Left out (tests): none is.
   */
  ownsWebhook?: (webhookId: string) => boolean;
  /**
   * The ctx a task's code sees: derived from the creating decree's ctx when there is one, else
   * rebuilt from the row (at boot, or when the task's code is swapped).
   */
  taskCtx(row: TaskRow, from?: Ctx): Promise<Ctx>;
  /**
   * Which code posted each message Herald posts (see posts.ts), so tasks hearing Herald's posts never hear their own.
   * Left out (tests): no post of Herald's is heard.
   */
  posts?: PostOrigins;
  /**
   * Runs a task's code (setup and every handler) on behalf of its owner, e.g. inside a courtier's guard. The monarch's
   * may run as they are: a handler keeps whoever was acting when its Discord event fired (a courtier's code faking one
   * stays a courtier's), and a task event's delivery has left its sender's. Left out (tests): every task's runs as is.
   */
  runAs?: <T>(row: TaskRow, fn: () => T) => T;
  /**
   * The built-in that takes `text` as typed, by its usage ("stop <task id>"), or null: a command one takes is never a
   * task's, and no task may claim it. Left out (tests): none does.
   */
  builtinUsage?: (text: string) => string | null;
  /** Called when a task is shut off after repeated failures. */
  onFailure?: (row: TaskRow, error: string) => void;
}
