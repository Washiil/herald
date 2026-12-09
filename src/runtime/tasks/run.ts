import type { TaskRow } from "../../db/index.ts";
import { TaskConsole } from "./console.ts";
import { scheduleAt } from "./schedule.ts";
import type { Emitter, TaskHandle } from "./types.ts";

/** What a running task needs from its manager: how to guard callbacks and how to save or finish. */
export interface RunHooks {
  /** Wraps a callback the task registers: runs it as the owner, counts failures and saves state. */
  guard<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => Promise<void>;
  /** Whether an event's arguments were caused by the bot itself (such events are skipped). */
  ignore(args: unknown[]): boolean;
  save(): void;
  done(): void;
}

const MIN_INTERVAL_MS = 1000;

/** One running instance of a task: the `task` object its code sees and every listener and timer it registered. */
export class TaskRun {
  readonly handle: TaskHandle;
  /** The state as last written to the database, as JSON. */
  savedState: string;
  failures = 0;
  stopped = false;
  /** Where its code's console output goes, besides the setup's result. */
  readonly output: TaskConsole;
  private readonly listeners: { event: string; fn: (...args: any[]) => void }[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly intervals = new Set<ReturnType<typeof setInterval>>();

  constructor(
    readonly row: TaskRow,
    private readonly client: Emitter,
    hooks: RunHooks,
  ) {
    this.savedState = row.state;
    this.output = new TaskConsole(row.id);
    const run = this;
    this.handle = {
      id: row.id,
      description: row.description,
      state: JSON.parse(row.state) as Record<string, any>,
      on(event, handler) {
        const guarded = hooks.guard(handler);
        const fn = (...args: any[]) => {
          if (!hooks.ignore(args)) void guarded(...args);
        };
        run.listeners.push({ event, fn });
        run.client.on(event, fn);
      },
      every(ms, fn) {
        run.intervals.add(setInterval(hooks.guard(fn), Math.max(MIN_INTERVAL_MS, ms)));
      },
      at(when, fn) {
        const guarded = hooks.guard(fn);
        scheduleAt(+when, () => void guarded(), run.timers);
      },
      save: () => hooks.save(),
      done: () => hooks.done(),
    };
  }

  /** The current state as JSON. */
  stateJson(): string {
    return JSON.stringify(this.handle.state ?? {});
  }

  /** Marks the run stopped and removes every listener and timer it registered. */
  clear(): void {
    this.stopped = true;
    for (const { event, fn } of this.listeners) this.client.off(event, fn);
    for (const t of this.timers) clearTimeout(t);
    for (const i of this.intervals) clearInterval(i);
  }
}
