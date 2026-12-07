import * as discord from "discord.js";
import type { TaskOwners } from "./court/index.ts";
import type { Store, TaskRow, TaskStatus } from "./db/index.ts";
import { runCode, type RunResult } from "./sandbox.ts";
import { describeError, errorLine, formatError } from "./util/errors.ts";

/** What a task list shows. */
export interface TaskSummary {
  id: string;
  description: string;
}

/** The task controls generated code gets as ctx.tasks. */
export interface TaskApi extends TaskOwners {
  list(): TaskSummary[];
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

export interface TaskManagerDeps {
  client: Emitter;
  store: Store;
  /** The bot's own user id, so a task never reacts to the bot's own actions. */
  botId: () => string | undefined;
  /** Builds the `ctx` for a task restored at boot (no triggering command message). */
  restoreCtx: (row: TaskRow) => Promise<unknown>;
  /** Adjusts the ctx a task's code sees (e.g. to charge its ctx.ai spend to the task). */
  prepareCtx?: (ctx: unknown, row: TaskRow) => unknown;
  /** Runs a task's code (setup and every handler) on behalf of its owner, e.g. inside a courtier's guard. */
  runAs?: <T>(row: TaskRow, fn: () => T) => T;
  /** Called when a task is shut off after repeated failures. */
  onFailure?: (row: TaskRow, error: string) => void;
}

const MAX_CONSECUTIVE_FAILURES = 5;
const MAX_TIMEOUT_MS = 2 ** 31 - 1; // setTimeout overflows past ~24.8 days

interface Running {
  row: TaskRow;
  handle: TaskHandle;
  listeners: { event: string; fn: (...args: any[]) => void }[];
  timers: Set<ReturnType<typeof setTimeout>>;
  intervals: Set<ReturnType<typeof setInterval>>;
  savedState: string;
  failures: number;
  stopped: boolean;
}

export class TaskManager implements TaskApi {
  private running = new Map<string, Running>();

  constructor(private deps: TaskManagerDeps) {}

  list(): TaskSummary[] {
    return [...this.running.values()].map((r) => summarize(r.row));
  }

  has(id: string): boolean {
    return this.running.has(id);
  }

  /** Saves a new task and starts it. If the setup code fails, the task is marked as errored. */
  async create(input: {
    description: string;
    code: string;
    commandId: number | null;
    ctx: unknown;
    ownerId?: string | null;
  }): Promise<{ id: string; result: RunResult }> {
    const id = this.newId();
    this.deps.store.insertTask({ id, description: input.description, code: input.code, commandId: input.commandId, ownerId: input.ownerId });
    const result = await this.start(this.deps.store.getTask(id)!, input.ctx);
    return { id, result };
  }

  /** Runs every active task's setup code again. Used at boot. */
  async restoreAll(): Promise<{ restored: number; failed: { row: TaskRow; error: string }[] }> {
    const failed: { row: TaskRow; error: string }[] = [];
    let restored = 0;
    for (const row of this.deps.store.activeTasks()) {
      let ctx: unknown;
      try {
        ctx = await this.deps.restoreCtx(row);
      } catch (err) {
        const e = describeError(err);
        this.deps.store.setTaskStatus(row.id, "error", `restore failed: ${errorLine(e)}`);
        failed.push({ row, error: e.message });
        continue;
      }
      const result = await this.start(row, ctx);
      if (result.ok) restored++;
      else failed.push({ row, error: result.error!.message });
    }
    return { restored, failed };
  }

  /** Tasks marked active in the database but not running (e.g. in safe mode). */
  dormant(): TaskSummary[] {
    return this.deps.store
      .activeTasks()
      .filter((row) => !this.running.has(row.id))
      .map(summarize);
  }

  /** Cancels a running task, or a dormant one so it isn't restored on the next boot. */
  cancel(id: string): boolean {
    const r = this.running.get(id);
    if (r) {
      this.stop(r, "cancelled");
      return true;
    }
    if (this.deps.store.getTask(id)?.status === "active") {
      this.deps.store.setTaskStatus(id, "cancelled");
      return true;
    }
    return false;
  }

  /** The courtier who owns a task (null for the monarch's), or undefined if there's no such active task. */
  ownerOf(id: string): string | null | undefined {
    const row = this.running.get(id)?.row ?? this.deps.store.getTask(id);
    return row && row.status === "active" ? row.owner_id : undefined;
  }

  /** Cancels every active task a courtier owns. */
  cancelOwnedBy(userId: string): number {
    const ids = this.deps.store
      .activeTasks()
      .filter((row) => row.owner_id === userId)
      .map((row) => row.id);
    for (const id of ids) this.cancel(id);
    return ids.length;
  }

  cancelAll(): number {
    const ids = [...this.running.keys(), ...this.dormant().map((t) => t.id)];
    for (const id of ids) this.cancel(id);
    return ids.length;
  }

  private async start(row: TaskRow, ctx: unknown): Promise<RunResult> {
    const running: Running = {
      row,
      handle: undefined!,
      listeners: [],
      timers: new Set(),
      intervals: new Set(),
      savedState: row.state,
      failures: 0,
      stopped: false,
    };
    running.handle = this.makeHandle(running);
    this.running.set(row.id, running);

    const taskCtx = this.deps.prepareCtx ? this.deps.prepareCtx(ctx, row) : ctx;
    const result = await this.runAs(row, () => runCode(row.code, { ctx: taskCtx, task: running.handle, discord }));
    if (!result.ok) {
      this.stop(running, "error", `setup failed: ${errorLine(result.error!)}`);
    } else if (!running.stopped) {
      this.persistState(running);
    }
    return result;
  }

  private makeHandle(r: Running): TaskHandle {
    const manager = this;
    const guard =
      <A extends unknown[]>(fn: (...args: A) => unknown) =>
      async (...args: A) => {
        if (r.stopped) return;
        try {
          await manager.runAs(r.row, () => fn(...args));
          r.failures = 0;
          if (!r.stopped) manager.persistState(r);
        } catch (err) {
          manager.recordFailure(r, err);
        }
      };

    return {
      id: r.row.id,
      description: r.row.description,
      state: JSON.parse(r.row.state) as Record<string, any>,
      on(event, handler) {
        const wrapped = guard(handler);
        const fn = (...args: any[]) => {
          if (involvesBot(args, manager.deps.botId())) return;
          void wrapped(...args);
        };
        r.listeners.push({ event, fn });
        manager.deps.client.on(event, fn);
      },
      every(ms, fn) {
        const interval = setInterval(guard(fn), Math.max(1000, ms));
        r.intervals.add(interval);
      },
      at(when, fn) {
        const run = guard(fn);
        scheduleAt(+when, () => void run(), r.timers);
      },
      save() {
        manager.persistState(r);
      },
      done() {
        manager.stop(r, "done");
      },
    };
  }

  private runAs<T>(row: TaskRow, fn: () => T): T {
    return this.deps.runAs ? this.deps.runAs(row, fn) : fn();
  }

  private persistState(r: Running): void {
    const json = JSON.stringify(r.handle.state ?? {});
    if (json === r.savedState) return;
    this.deps.store.saveTaskState(r.row.id, r.handle.state);
    r.savedState = json;
  }

  private recordFailure(r: Running, err: unknown): void {
    const message = formatError(err);
    console.error(`[task ${r.row.id}] ${message}`);
    r.failures++;
    if (r.failures >= MAX_CONSECUTIVE_FAILURES) {
      this.stop(r, "error", `failed ${r.failures} times in a row; last error: ${message}`);
      this.deps.onFailure?.(r.row, message);
    } else {
      this.deps.store.setTaskStatus(r.row.id, "active", message);
    }
  }

  private stop(r: Running, status: Exclude<TaskStatus, "active">, error: string | null = null): void {
    if (r.stopped) return;
    r.stopped = true;
    for (const { event, fn } of r.listeners) this.deps.client.off(event, fn);
    for (const t of r.timers) clearTimeout(t);
    for (const i of r.intervals) clearInterval(i);
    this.persistState(r);
    this.deps.store.setTaskStatus(r.row.id, status, error);
    this.running.delete(r.row.id);
  }

  private newId(): string {
    for (;;) {
      const id = `t${Math.random().toString(36).slice(2, 6)}`;
      if (!this.deps.store.getTask(id)) return id;
    }
  }
}

/**
 * Runs `fn` at `target` (a ms timestamp), or right away if it's past. Delays beyond setTimeout's
 * limit are covered by re-arming. The pending timer is kept in `timers` so it can be cleared.
 */
function scheduleAt(target: number, fn: () => void, timers: Set<ReturnType<typeof setTimeout>>): void {
  const delay = Math.max(0, target - Date.now());
  const timer = setTimeout(() => {
    timers.delete(timer);
    if (delay > MAX_TIMEOUT_MS) scheduleAt(target, fn, timers);
    else fn();
  }, Math.min(delay, MAX_TIMEOUT_MS));
  timers.add(timer);
}

function summarize(row: TaskRow): TaskSummary {
  return { id: row.id, description: row.description };
}

/** The user an event argument is about, for the kinds that are about one user. */
function userOf(a: object): string | undefined {
  if (a instanceof discord.User || a instanceof discord.GuildMember || a instanceof discord.VoiceState) return a.id;
  if (a instanceof discord.Presence) return a.userId;
  return undefined;
}

/** True if an event was caused by the bot itself (its own message, reaction, member, voice or presence update...). */
export function involvesBot(args: unknown[], botId: string | undefined): boolean {
  if (!botId) return false;
  return args.some((a) => {
    if (!a || typeof a !== "object") return false;
    if ((a as { author?: { id?: string } }).author?.id === botId) return true;
    return userOf(a) === botId;
  });
}
