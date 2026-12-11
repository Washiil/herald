import { type Chain, currentChain } from "../../court/index.ts";
import { listenAsHerald, releaseListener } from "../../court/listener-guard.ts";
import type { TaskRow } from "../../db/index.ts";
import { formatError } from "../../util/errors.ts";
import { droppedLine, heardName, onBus, payloadJson, sentName, TASK_EVENT, type TaskBus, type TaskEvent } from "./bus.ts";
import { type Answer, commandPhrase, MAX_COMMANDS } from "./commands.ts";
import { TaskConsole } from "./console.ts";
import type { TaskPulse } from "./pulse.ts";
import { scheduleAt } from "./schedule.ts";
import type { Emitter, TaskHandle } from "./types.ts";

/** What a running task needs from its manager: how to guard callbacks and how to save or finish. */
export interface RunHooks {
  /**
   * Wraps a callback the task registers: runs it as the owner, counts failures and saves state. Each call names the chain
   * the run is part of (see chain.ts): a Discord event's is that of the code that fired it (START for one from Discord
   * itself), a timer's its timerChain, and a task event's one hop on from its sender's.
   */
  guard<A extends unknown[]>(fn: (...args: A) => unknown): (chain: Chain, ...args: A) => Promise<void>;
  /** Whether an event's arguments were caused by the bot itself (such events are skipped). */
  ignore(args: unknown[]): boolean;
  /**
   * Delivers a messageCreate to a listener that hears Herald's own posts ({ herald: true }): as to any listener for a
   * member's message; for Herald's own, `deliver` gets the chain one hop on from the post's, unless it's this task's own
   * post or past the hop limit (then it isn't delivered).
   */
  heraldPost(args: unknown[], deliver: (chain: Chain) => void): void;
  /**
   * The chain a timer set now carries on: that of the handler or timer that sets it (so answering through a timer doesn't
   * start afresh), or START when the setup sets it, as what set the task up has no say over what it does later.
   */
  timerChain(): Chain;
  /**
   * Claims a command phrase for the task (see commands.ts), answered by `answer`, a guarded handler. Throws if a built-in
   * takes the phrase, or it is, starts with or begins another task's.
   */
  claim(phrase: string, answer: Answer): void;
  save(): void;
  done(): void;
}

const MIN_INTERVAL_MS = 1000;
/** How many of its latest runs' outcomes a task keeps, for its pulse. */
const RECENT_RUNS = 12;
/** How many of the event names it has sent a task keeps (the latest), for its pulse and the task lists. */
const SENT_NAMES = 16;
/** How many task.state keys a task may expose, and how long each may be. */
const MAX_EXPOSED = 32;
const MAX_KEY_LENGTH = 64;

/** Whether `value` is a number that's neither NaN nor infinite. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A bad argument as an error names it: a number or string as it is, an invalid Date as such, anything else by its type. */
function argText(value: unknown): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  return value instanceof Date ? "an invalid Date" : typeof value;
}

/**
 * Whether a listener's options opt it in to Herald's own posts: `herald`, read once, true or false. Only messageCreate
 * takes it: Herald's other doings (reactions, edits, member updates) can't be told apart by the task whose code did them,
 * so a task couldn't be kept from hearing its own.
 */
function hearsHerald(event: string, options: unknown): boolean {
  if (options === undefined || options === null) return false;
  if (typeof options !== "object") throw new Error("task.on's options are an object: { herald: true }.");
  const herald: unknown = (options as { herald?: unknown }).herald;
  if (herald === undefined || herald === false) return false;
  if (herald !== true) throw new Error("task.on's `herald` option is true or false.");
  if (event !== "messageCreate")
    throw new Error(`Only "messageCreate" can hear Herald's own posts ({ herald: true }), not ${JSON.stringify(event)}.`);
  return true;
}

/** Whether parsed JSON is an object of keys (not null, a list or a plain value). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the keys task.expose was given: throws unless each is a string of 1 to MAX_KEY_LENGTH characters. */
function checkKeys(keys: unknown[]): asserts keys is string[] {
  for (const key of keys)
    if (typeof key !== "string" || !key.length || key.length > MAX_KEY_LENGTH)
      throw new Error(`task.expose takes task.state keys of 1 to ${MAX_KEY_LENGTH} characters: got ${JSON.stringify(key) ?? String(key)}.`);
}

/**
 * One running instance of a task: the `task` object its code sees and every listener and timer it registered. Once it has
 * stopped (finished, cancelled or swapped for new code), registering does nothing, so a handler still running then can't
 * leave a listener or timer behind.
 */
export class TaskRun {
  readonly handle: TaskHandle;
  /** Where its code's console output goes, besides the setup's result. */
  readonly output: TaskConsole;
  /** What it listens to, on the Discord client or the task bus, and how to stop listening. */
  private readonly listeners: { event: string; herald?: boolean; off: () => void }[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly intervals = new Set<ReturnType<typeof setInterval>>();
  /** Its repeating timers' periods and when each was set, to work out when they fire next. */
  private readonly repeats: { ms: number; since: number }[] = [];
  /** When its one-off timers are due (each leaves once it fires). */
  private readonly due = new Set<number>();
  private readonly recent: boolean[] = [];
  /** The task events it has sent since it started, by their full names ("task:pet.died"), the latest last. */
  private readonly sent = new Set<string>();
  /** The task.state keys other tasks may read (ctx.tasks.peek), as its code named them since it started. */
  private readonly exposed = new Set<string>();
  /** The command phrases it claims (task.command), as its code claimed them since it started. */
  private readonly commands = new Set<string>();
  private lastSaved: string;
  private failedInARow = 0;
  private cleared = false;

  constructor(
    readonly row: TaskRow,
    private readonly client: Emitter,
    private readonly bus: TaskBus,
    hooks: RunHooks,
  ) {
    this.lastSaved = row.state;
    this.output = new TaskConsole(row.id);
    const run = this;
    this.handle = {
      id: row.id,
      get description() {
        return row.description; // as it's now: a rename changes the running row (TaskManager.rename)
      },
      state: JSON.parse(row.state) as Record<string, any>,
      on(event, handler, options) {
        // Only a name: anything else would be kept, and listed (pulses, task lists), with code of its own in it.
        if (typeof event !== "string") throw new Error(`task.on takes an event's name: got ${argText(event)}.`);
        const herald = hearsHerald(event, options);
        if (onBus(event)) return run.hear(heardName(event), hooks.guard(handler));
        if (run.stopped) return;
        const guarded = hooks.guard(handler);
        const fn = herald
          ? (...args: any[]) => hooks.heraldPost(args, (chain) => void guarded(chain, ...args))
          : (...args: any[]) => {
              if (!hooks.ignore(args)) void guarded(currentChain(), ...args);
            };
        // Herald's own listener, registered outside the code's work, so the listener guard leaves it be (each run takes its
        // context from its event, as the chain needs), and kept: code removing the client's listeners leaves it.
        listenAsHerald(run.client, event, fn);
        run.listeners.push({ event, herald, off: () => releaseListener(run.client, event, fn) });
      },
      command(phrase, handler) {
        const claimed = commandPhrase(phrase);
        if (run.stopped) return;
        if (run.commands.has(claimed)) throw new Error(`This task claims "${claimed}" already.`);
        if (run.commands.size >= MAX_COMMANDS) throw new Error(`A task claims at most ${MAX_COMMANDS} commands.`);
        hooks.claim(claimed, hooks.guard(handler));
        run.commands.add(claimed);
      },
      emit(name, payload = {}) {
        const full = sentName(TASK_EVENT, name);
        const json = payloadJson(payload);
        if (run.stopped) return;
        run.noteSent(full);
        const event = { name: full, taskId: row.id, ownerId: row.owner_id, guildId: row.guild_id, at: Date.now() };
        if (run.bus.send(event, json) === "dropped") run.output.write("warn", droppedLine(full));
      },
      expose(...keys) {
        checkKeys(keys);
        if (run.stopped) return;
        const all = new Set([...run.exposed, ...keys]);
        if (all.size > MAX_EXPOSED) throw new Error(`A task exposes at most ${MAX_EXPOSED} task.state keys; this would make ${all.size}.`);
        for (const key of keys) run.exposed.add(key);
      },
      every(ms, fn) {
        if (!isFiniteNumber(ms)) throw new Error(`task.every takes a period in ms, a finite number: got ${argText(ms)}.`);
        if (run.stopped) return;
        const period = Math.max(MIN_INTERVAL_MS, ms);
        const guarded = hooks.guard(fn);
        const chain = hooks.timerChain();
        run.repeats.push({ ms: period, since: Date.now() });
        run.intervals.add(setInterval(() => void guarded(chain), period));
      },
      at(when, fn) {
        const due = when instanceof Date ? when.getTime() : when;
        if (!isFiniteNumber(due)) throw new Error(`task.at takes a Date or a timestamp in ms: got ${argText(when)}.`);
        if (run.stopped) return;
        const guarded = hooks.guard(fn);
        const chain = hooks.timerChain();
        run.due.add(due);
        scheduleAt(
          due,
          () => {
            run.due.delete(due);
            void guarded(chain);
          },
          run.timers,
        );
      },
      save: () => hooks.save(),
      done: () => hooks.done(),
    };
  }

  /** Listens for a task or Herald event on the bus, each delivery a run of the chain it continues (not once stopped). */
  private hear(name: string, guarded: (chain: Chain, payload: unknown, event: TaskEvent) => Promise<void>): void {
    if (this.stopped) return;
    const off = this.bus.on(name, {
      taskId: this.row.id,
      guildId: this.row.guild_id,
      hear: (payload, event, chain) => void guarded(chain, payload, event),
    });
    this.listeners.push({ event: name, off });
  }

  /** The state as last written to the database, as JSON. */
  get savedState(): string {
    return this.lastSaved;
  }

  /** Notes that its state was written to the database as `json`. */
  saved(json: string): void {
    this.lastSaved = json;
  }

  /** How many of its runs in a row have failed. */
  get failures(): number {
    return this.failedInARow;
  }

  /** Whether it has stopped: finished, cancelled, paused or swapped for new code. */
  get stopped(): boolean {
    return this.cleared;
  }

  /** Notes how a run went (keeping the latest few outcomes) and returns how many in a row have now failed. */
  ran(ok: boolean): number {
    this.recent.push(ok);
    if (this.recent.length > RECENT_RUNS) this.recent.shift();
    this.failedInARow = ok ? 0 : this.failedInARow + 1;
    return this.failedInARow;
  }

  /** Notes an event name it sent, keeping the latest few. */
  private noteSent(name: string): void {
    this.sent.delete(name);
    this.sent.add(name);
    if (this.sent.size > SENT_NAMES) this.sent.delete(this.sent.values().next().value!);
  }

  /** What it waits on now and how its latest runs went. */
  pulse(now = Date.now()): TaskPulse {
    const next = [
      ...this.repeats.map((r) => r.since + r.ms * (Math.floor((now - r.since) / r.ms) + 1)),
      ...[...this.due].filter((at) => at > now),
    ];
    return {
      commands: [...this.commands],
      events: [...new Set(this.listeners.map((l) => l.event))],
      every: this.repeats.map((r) => r.ms),
      nextRunAt: next.length ? Math.min(...next) : null,
      recentRuns: [...this.recent],
      emits: [...this.sent],
      exposes: [...this.exposed],
      hearsHerald: this.listeners.some((l) => l.herald),
    };
  }

  /**
   * What other tasks can build on, or must keep clear of: the command phrases it claims, the task and Herald events it
   * listens to and the task events it has sent lately, by their full names (as task.on takes them), the task.state keys it
   * exposes, and whether it hears Herald's own posts.
   */
  shared(): { commands: string[]; hears: string[]; emits: string[]; exposes: string[]; hearsHerald: boolean } {
    const { commands, events, emits, exposes, hearsHerald } = this.pulse();
    return { commands, hears: events.filter(onBus), emits, exposes, hearsHerald };
  }

  /**
   * A copy of the task.state keys it exposes, as last saved (after its latest run, or its latest task.save()), leaving out
   * those it hasn't set; null if it exposes none. It's parsed from the saved JSON, so none of its code runs (no getter or
   * toJSON of its live state) and nothing it holds is shared with the reader.
   */
  peek(): Record<string, unknown> | null {
    if (!this.exposed.size) return null;
    const saved: unknown = JSON.parse(this.lastSaved);
    if (!isPlainObject(saved)) return null; // a state saved as null, a list or a string has no keys to expose
    return Object.fromEntries([...this.exposed].filter((key) => Object.hasOwn(saved, key)).map((key) => [key, saved[key]]));
  }

  /**
   * The current state as JSON, or why it can't be saved (a toJSON that throws, a BigInt, a function). Call it as the
   * task's owner: turning the state into JSON runs its getters and toJSON.
   */
  stateJson(): { json: string } | { error: string } {
    try {
      const json = JSON.stringify(this.handle.state ?? {});
      return typeof json === "string" ? { json } : { error: "task.state couldn't be saved: it isn't JSON" };
    } catch (err) {
      return { error: `task.state couldn't be saved: ${formatError(err)}` };
    }
  }

  /**
   * Marks the run stopped and removes every listener and timer it registered. Its commands are its manager's to let go
   * (an update holds them for the task until its swap settles), and answer nothing once it has stopped.
   */
  clear(): void {
    this.cleared = true;
    for (const { off } of this.listeners) off();
    for (const t of this.timers) clearTimeout(t);
    for (const i of this.intervals) clearInterval(i);
  }
}
