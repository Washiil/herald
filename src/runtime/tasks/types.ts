import type { TaskOwners } from "../../court/index.ts";
import type { Store, TaskRow } from "../../db/index.ts";
import type { RunResult } from "../sandbox.ts";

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
}

/** The task controls generated code gets as ctx.tasks. */
export interface TaskApi extends TaskOwners {
  /** Running tasks: those of one server if `guildId` is given, else all. */
  list(guildId?: string | null): TaskSummary[];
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
  on(event: string, handler: (...args: any[]) => unknown): void;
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
  /** Whether a webhook is one of Herald's (its personas post through them), so a task never reacts to their posts either. */
  ownsWebhook?: (webhookId: string) => boolean;
  /**
   * The ctx a task's code sees: derived from the creating decree's ctx when there is one, else
   * rebuilt from the row (at boot, or when the task's code is swapped).
   */
  taskCtx(row: TaskRow, from?: Ctx): Promise<Ctx>;
  /** Runs a task's code (setup and every handler) on behalf of its owner, e.g. inside a courtier's guard. */
  runAs?: <T>(row: TaskRow, fn: () => T) => T;
  /** Called when a task is shut off after repeated failures. */
  onFailure?: (row: TaskRow, error: string) => void;
}
