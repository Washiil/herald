import { AsyncLocalStorage } from "node:async_hooks";
import * as discord from "discord.js";
import { type Chain, currentChain, firedByCode, inChain, START } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { describeError, errorLine, formatError } from "../../util/errors.ts";
import { bus } from "../../util/events.ts";
import { logger, workLogger, workScope } from "../../util/log.ts";
import { isDiscordId } from "../../util/snowflake.ts";
import { type RunResult, runCode } from "../sandbox.ts";
import { droppedLine, HERALD_EVENT, payloadJson, sentName, TaskBus } from "./bus.ts";
import { decreed, MAX_HOPS } from "./chain.ts";
import { fromOtherGuild, guildsInEvent, involvesBot, sharesServer } from "./events.ts";
import type { TaskPulse } from "./pulse.ts";
import { isPlainObject, TaskRun } from "./run.ts";
import type { TaskApi, TaskChange, TaskManagerDeps, TaskSummary, TaskUpdate } from "./types.ts";

const MAX_CONSECUTIVE_FAILURES = 5;

/**
 * One run of a task's handler or timer, live while its code runs: until what it returned settles. What it leaves behind
 * (a timer of its own, a promise it didn't await) carries the same token in its async context, but by then a dead one.
 */
interface HandlerRun {
  readonly run: TaskRun;
  live: boolean;
}
const FROZE_AT_BOOT = "Herald froze while starting this task last time, so it wasn't restored (see its code with `code <id>`).";

/** Persistent tasks: creates, restores, updates and stops them, keeping the database in step. */
export class TaskManager<Ctx = unknown> implements TaskApi {
  private running = new Map<string, TaskRun>();
  private restoreInProgress = false;
  /**
   * Where tasks' events go (task.emit, and Herald's own): its own, so the Discord client can't fake one. A delivery leaves
   * its sender's log scope and whoever is acting for it (deps.outside): the listener's run sets its own, and Herald's
   * work around it (a switched-off task's notice) is nobody's.
   */
  private readonly taskBus = new TaskBus((fn) => workScope.exit(() => (this.deps.outside ? this.deps.outside(fn) : fn())));
  /**
   * The handler or timer run the running code is part of (it follows awaits and timers): none in setup code, a decree's
   * code or Herald's own work. Only a task's own handlers, while they run, may do some things (handlerOf).
   */
  private readonly handling = new AsyncLocalStorage<HandlerRun>();

  constructor(private deps: TaskManagerDeps<Ctx>) {}

  list(guildId?: string | null): TaskSummary[] {
    return [...this.running.values()].map((r) => ({ ...summarize(r.row), failures: r.failures, ...r.shared() })).filter(inGuild(guildId));
  }

  /**
   * A copy of the task.state keys running task `id` exposes (see TaskRun.peek), if it runs in a server that meets
   * `guildId`'s (sharesServer); null if there's no such task, or it exposes nothing. Left out, `guildId` means any
   * server: for Herald's own use, as generated code's ctx.tasks always passes its server.
   */
  peek(id: string, guildId?: string | null): Record<string, unknown> | null {
    const run = this.running.get(id);
    if (!run || !sharesServer(guildId, run.row.guild_id)) return null;
    return run.peek();
  }

  /**
   * Sends Herald's own event "herald:<name>" to the running tasks of server `guildId` that listen for it (to every
   * server's, if null), as a task's event is sent: a copy each, once, not stored, one hop along the running code's chain.
   * The task whose code made Herald send it (by setting a status, say) doesn't hear it, as a task never hears its own.
   * Throws if the name or payload is bad. If it's dropped, the task whose code called this says so on its console, held
   * to its line limits so it can't flood the log this way, else Herald does.
   */
  emitHerald(name: string, payload: unknown, guildId: string | null): void {
    const event = { name: sentName(HERALD_EVENT, name), taskId: null, ownerId: null, guildId, at: Date.now() };
    const { task } = currentChain();
    if (this.taskBus.send(event, payloadJson(payload), task) !== "dropped") return;
    const run = task ? this.running.get(task) : undefined;
    if (run) run.output.write("warn", droppedLine(event.name));
    else workLogger().warn(droppedLine(event.name));
  }

  /** What a running task waits on and how its latest runs went; null if it isn't running. */
  pulse(id: string): TaskPulse | null {
    return this.running.get(id)?.pulse() ?? null;
  }

  has(id: string): boolean {
    return this.running.has(id);
  }

  /** Saves a new task and starts it with a ctx derived from the creating decree's. If setup fails, the task is marked as errored. */
  async create(input: {
    description: string;
    code: string;
    commandId: number | null;
    ctx: Ctx;
    ownerId?: string | null;
    /** The server it belongs to; it only sees that server's events. */
    guildId?: string | null;
    /** The task whose decree wrote its code, if one did: it may then issue no decrees (see TaskRow.written_by_task). */
    writtenByTask?: string | null;
  }): Promise<{ id: string; result: RunResult }> {
    const id = this.newId();
    this.deps.store.insertTask({
      id,
      description: input.description,
      code: input.code,
      commandId: input.commandId,
      ownerId: input.ownerId,
      guildId: input.guildId,
      writtenByTask: input.writtenByTask,
    });
    const row = this.deps.store.getTask(id)!;
    const result = await this.start(row, await this.deps.taskCtx(row, input.ctx));
    return { id, result };
  }

  /**
   * Runs every active task's setup code again. Used at boot. The task being set up is recorded first:
   * setup code stuck in a loop freezes the whole process, so if the record is still there on the next
   * boot, that task is the one that froze Herald, and it's marked errored instead of restored.
   */
  async restoreAll(): Promise<{ restored: number; failed: { row: TaskRow; error: string }[] }> {
    this.restoreInProgress = true;
    try {
      return await this.restoreRows();
    } finally {
      this.restoreInProgress = false;
    }
  }

  /**
   * Whether restoreAll is running right now (unlike the database's restore record, which outlives a boot
   * that froze). It has read the active rows already, so changing a dormant one meanwhile would be lost.
   */
  get restoring(): boolean {
    return this.restoreInProgress;
  }

  private async restoreRows(): Promise<{ restored: number; failed: { row: TaskRow; error: string }[] }> {
    const failed: { row: TaskRow; error: string }[] = [];
    let restored = 0;
    const froze = this.deps.store.restoringTask();
    for (const row of this.deps.store.activeTasks()) {
      if (row.id === froze) {
        this.setStatus(row.id, "error", FROZE_AT_BOOT);
        failed.push({ row, error: FROZE_AT_BOOT });
        continue;
      }
      this.deps.store.setRestoringTask(row.id);
      let ctx: Ctx;
      try {
        ctx = await this.deps.taskCtx(row);
      } catch (err) {
        const e = describeError(err);
        this.setStatus(row.id, "error", `restore failed: ${errorLine(e)}`);
        failed.push({ row, error: e.message });
        continue;
      }
      const result = await this.start(row, ctx);
      if (result.ok) restored++;
      else failed.push({ row, error: result.error!.message });
    }
    this.deps.store.setRestoringTask(null);
    return { restored, failed };
  }

  /** Tasks marked active in the database but not running (e.g. in safe mode), in one server if `guildId` is given. */
  dormant(guildId?: string | null): TaskSummary[] {
    return this.deps.store
      .activeTasks()
      .filter((row) => !this.running.has(row.id))
      .map(summarize)
      .filter(inGuild(guildId));
  }

  /** Cancels a running task, or a dormant one so it isn't restored on the next boot. */
  cancel(id: string): boolean {
    const r = this.running.get(id);
    if (r) {
      this.stop(r, "cancelled");
      return true;
    }
    if (this.deps.store.getTask(id)?.status !== "active") return false;
    this.setStatus(id, "cancelled");
    return true;
  }

  /**
   * Task `id`'s row, as Herald keeps it, when the code running now is one of that task's own handler or timer runs, still
   * running, of the task as it runs now (not a run of its code from before it was cancelled, updated or finished: those
   * leave the running tasks); null anywhere else: its setup, what a handler left behind once it ended, another task's
   * run, a decree's code, Herald's own work. For what only a task's handlers may do (ctx.decree).
   */
  handlerOf(id: string): TaskRow | null {
    const handler = this.handling.getStore();
    return handler?.live && handler.run === this.running.get(id) ? handler.run.row : null;
  }

  /**
   * The courtier who owns a task (null for the monarch's), or undefined if there's no such active task in a server that
   * meets `guildId`'s (sharesServer; left out, any server, as for peek).
   */
  ownerOf(id: string, guildId?: string | null): string | null | undefined {
    const row = this.running.get(id)?.row ?? this.deps.store.getTask(id);
    return row && row.status === "active" && sharesServer(guildId, row.guild_id) ? row.owner_id : undefined;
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

  /** Cancels every active task, or every one in a server if `guildId` is given. */
  cancelAll(guildId?: string | null): number {
    const ids = [...this.list(guildId), ...this.dormant(guildId)].map((t) => t.id);
    for (const id of ids) this.cancel(id);
    return ids.length;
  }

  /**
   * Stops every running task without ending it: state is saved and the rows stay active, so the
   * tasks are restored on the next boot. Used at shutdown.
   */
  pauseAll(): number {
    this.deps.store.setRestoringTask(null); // a clean stop mid-restore isn't a freeze
    const runs = [...this.running.values()];
    for (const r of runs) {
      this.saveOnLeaving(r);
      this.halt(r);
    }
    return runs.length;
  }

  /**
   * Swaps a running task's code, keeping its id, owner and progress, and runs the new setup with the
   * same ctx a restart would get. If the new setup fails, the previous code and state go back in, so
   * a bad edit never loses a task. Returns null if no such task is running. Events that arrive while
   * the swap is underway are missed.
   */
  async update(id: string, change: TaskChange): Promise<TaskUpdate | null> {
    const old = this.running.get(id);
    if (!old) return null;
    this.saveOnLeaving(old);
    const previous: TaskRow = { ...old.row, state: old.savedState, last_error: this.deps.store.getTask(id)?.last_error ?? null };
    const kept: unknown = JSON.parse(old.savedState); // the keys change.state sets go onto it, if it has keys at all
    const next: TaskRow = {
      ...old.row,
      code: change.code,
      description: change.description ?? old.row.description,
      state: JSON.stringify({ ...(isPlainObject(kept) ? kept : {}), ...change.state }),
      written_by_task: change.writtenByTask ?? old.row.written_by_task, // once written by a task's decree, always so
    };
    const ctx = await this.deps.taskCtx(next); // before halting, so a failure here changes nothing
    if (this.running.get(id) !== old) return null; // stopped (say, cancelled) or swapped meanwhile: it's not this one's to swap
    this.halt(old);

    const { run, result } = await this.launch(next, ctx);
    if (result.ok) {
      this.deps.store.updateTask(id, { code: next.code, description: next.description, writtenByTask: next.written_by_task });
      this.announceActive(run, null);
      return { result, rolledBack: false };
    }
    // The failed setup may have finished the task or saved state before throwing: put the row back too. (Starting the
    // previous code writes its state: launch saves what its setup leaves, and a stop saves too. If even the previous
    // setup now fails on a state it can't save, the task ends errored, and its row keeps whatever the failed new setup
    // saved part way: a dead row's state, accepted as it is.)
    this.halt(run);
    this.deps.store.setTaskStatus(id, "active", previous.last_error);
    await this.start(previous, ctx);
    return { result, rolledBack: true };
  }

  /** Runs a task's setup code and marks it errored if that fails. */
  private async start(row: TaskRow, ctx: Ctx): Promise<RunResult> {
    const { run, result, unsaveable } = await this.launch(row, ctx);
    if (!result.ok) {
      const error = `setup failed: ${errorLine(result.error!)}`;
      logger(`task ${row.id}`).warn(error);
      this.stop(run, "error", error, !unsaveable); // a state that couldn't be saved just now isn't tried again
      return result;
    }
    if (run.stopped) return result; // the setup called task.done(), and stop() announced it
    this.announceActive(run, row.last_error);
    return result;
  }

  /** Announces a task whose setup worked as active, unless the setup called task.done() (stop() announced that). */
  private announceActive(run: TaskRun, error: string | null): void {
    if (run.stopped) return;
    bus.emit("task.status", { id: run.row.id, status: "active", error });
  }

  /**
   * Registers a task as running, runs its setup code and saves the state it leaves (an update's merged state included),
   * leaving what to do with a failure to the caller. A setup whose state can't be saved has failed: it would leave the
   * same state on every start, and the database would never hold what the task runs with.
   */
  private async launch(row: TaskRow, ctx: Ctx): Promise<{ run: TaskRun; result: RunResult; unsaveable?: true }> {
    const run: TaskRun = new TaskRun(row, this.deps.client, this.taskBus, {
      guard: (fn) => this.guard(run, fn),
      ignore: (args) => involvesBot(args, this.deps.botId(), this.deps.ownsWebhook) || fromOtherGuild(args, row.guild_id),
      heraldPost: (args, deliver) => this.deliverPost(run, args, deliver),
      timerChain: () => (this.handling.getStore()?.run === run ? currentChain() : START),
      save: () => {
        const unsaved = this.persistState(run);
        if (unsaved) throw new Error(unsaved);
      },
      done: () => this.stop(run, "done"),
    });
    this.running.set(row.id, run);
    // Setup code goes on the chain it's set up in (START, unless a decree a task issued sets it up): what it sends and posts
    // as it runs counts from there, so setting up a task is no way round the hop limit nor the decree rule. What it
    // registers for later starts afresh: its listeners' runs as their events do, its timers' at START (timerChain). It is
    // never a handler run, whoever sets it up (handlerOf).
    const result = await this.handling.exit(() =>
      inChain(this.chainOf(row, currentChain()), row.id, () =>
        this.runAs(row, () => runCode(row.code, { ctx, task: run.handle, discord }, { onLog: run.output.write })),
      ),
    );
    if (!result.ok || run.stopped) return { run, result }; // (a setup that called task.done() saved as it stopped)
    const unsaved = this.persistState(run, true);
    if (!unsaved) return { run, result };
    const failed: RunResult = { ok: false, logs: result.logs, ms: result.ms, error: { name: "Error", message: unsaved } };
    return { run, result: failed, unsaveable: true };
  }

  /**
   * Wraps a task callback: skips it once stopped, runs it as the owner (awaiting what it returns and describing what it
   * throws there too: see outcomeOf), saves state, times it, and counts failures. Each
   * run is this task's code, part of the chain it's given. It keeps the async context it's called in: a Discord event's
   * (so a courtier's code that fires one stays the courtier's, the rest guard and all), a timer's (where it was set), or
   * a task event's, which the bus has taken out of its sender's (see taskBus).
   */
  private guard<A extends unknown[]>(r: TaskRun, fn: (...args: A) => unknown) {
    const run = async (handler: HandlerRun, ...args: A): Promise<void> => {
      if (r.stopped) return;
      this.deps.store.recordTaskRun(r.row.id);
      r.output.newRun();
      const started = performance.now();
      let error: string | null;
      try {
        error = await this.runAs(r.row, () => outcomeOf(fn, args));
      } finally {
        handler.live = false; // what it left running is no longer this run
      }
      if (error === null && !r.stopped) error = this.persistState(r); // a state it can't save is this run's failure
      if (error === null) r.failures = 0;
      r.recordOutcome(error === null);
      if (bus.listening("task.run")) bus.emit("task.run", { id: r.row.id, ms: performance.now() - started, ok: error === null, error });
      if (error !== null) this.recordFailure(r, error);
    };
    return (chain: Chain, ...args: A): Promise<void> => {
      const handler: HandlerRun = { run: r, live: true };
      return inChain(this.chainOf(r.row, chain), r.row.id, () => this.handling.run(handler, () => run(handler, ...args)));
    };
  }

  /**
   * The chain a run of task `row`'s code goes on: `chain`, marked as past a task's decree (decreed) for a task whose code
   * such a decree wrote, so nothing it does, ever, sets off a decree: a decree can't leave behind a task that issues them
   * by way of others.
   */
  private chainOf(row: TaskRow, chain: Chain): Chain {
    return row.written_by_task ? decreed(chain) : chain;
  }

  /**
   * A messageCreate for a listener that hears Herald's own posts. Another server's is skipped, and a member's goes as to
   * any listener. One of Herald's own (its, or a persona's) is heard only if it's a post in a server that says something
   * (not a system message, nothing outside a server: Herald's DMs are private) and Herald knows which code posted it
   * (PostOrigins): then it goes one hop along that code's chain, never to that code's own task. If who posted it is still
   * being learned, it waits: the continuation runs in the context the event came in (none, from the gateway), never the
   * poster's. Fired by running code instead (a faked event, a decree's code's too: firedByCode), it goes as any faked event
   * does: in that code's chain and context, its origin never looked up, so a fake can't pass for another task's post nor
   * keep one from hearing.
   */
  private deliverPost(r: TaskRun, args: unknown[], deliver: (chain: Chain) => void): void {
    if (fromOtherGuild(args, r.row.guild_id)) return;
    if (!involvesBot(args, this.deps.botId(), this.deps.ownsWebhook)) {
      deliver(currentChain());
      return;
    }
    const message = args[0];
    if (!guildsInEvent([message]).length || (message as { system?: unknown } | null)?.system === true) return;
    if (firedByCode()) {
      deliver(currentChain());
      return;
    }
    const origin = this.deps.posts?.originOf(message) ?? null;
    if (origin instanceof Promise) void origin.then((posted) => this.hearPost(r, message, posted, deliver));
    else this.hearPost(r, message, origin, deliver);
  }

  /**
   * Delivers Herald's post, made as `posted`, one hop on: not to the task that posted it, nor past the hop limit, and not
   * at all if who posted it is unknown (null), which is noted in Herald's log at debug level, by ids alone, so a task that
   * didn't answer can be looked into.
   */
  private hearPost(r: TaskRun, message: unknown, posted: Chain | null, deliver: (chain: Chain) => void): void {
    if (r.stopped) return;
    if (!posted) {
      logger(`task ${r.row.id}`).debug(
        `Herald's post (message ${messageId(message)}) wasn't heard: Herald doesn't know which code posted it`,
      );
      return;
    }
    if (posted.task === r.row.id) return;
    const depth = posted.depth + 1;
    if (depth <= MAX_HOPS) {
      deliver({ task: null, origin: posted.task, depth, decreed: posted.decreed });
      return;
    }
    if (!this.deps.posts?.firstDrop(message)) return;
    const line = droppedLine(`A post (message ${messageId(message)}) to tasks hearing Herald's`);
    const poster = posted.task ? this.running.get(posted.task) : undefined;
    if (poster) poster.output.write("warn", line);
    else workLogger().warn(line);
  }

  private runAs<T>(row: TaskRow, fn: () => T): T {
    return workScope.run(`task ${row.id}`, () => (this.deps.runAs ? this.deps.runAs(row, fn) : fn()));
  }

  /**
   * Writes a task's state to the database if it changed since it was last written (whatever it is, if `force`). It's
   * turned into JSON as the task's owner, once: a getter or toJSON in it is the task's own code, and must never run as
   * whoever happens to save it (Herald after a handler, the panel on an update). Never throws: says why it couldn't
   * save, as text made as the owner too (then the last saved state stays), or null once saved.
   */
  private persistState(r: TaskRun, force = false): string | null {
    const state = this.runAs(r.row, () => r.stateJson());
    if ("error" in state) return state.error;
    if (state.json === r.savedState && !force) return null;
    this.deps.store.saveTaskStateJson(r.row.id, state.json);
    r.savedState = state.json;
    return null;
  }

  /**
   * Saves a task's state as it stops, pauses or is swapped, whether or not it changed since it was last saved: an update
   * whose setup finished the task at once has its merged state written only here. If it can't be saved, it says so and
   * the last saved state stays: stopping it must go on all the same, or a task cancelled (or a courtier dismissed) would
   * stay active.
   */
  private saveOnLeaving(r: TaskRun): void {
    const unsaved = this.persistState(r, true);
    if (unsaved) logger(`task ${r.row.id}`).warn(`${unsaved}; the last saved state stays`);
  }

  /** Logs a failed run and counts it; a run that has stopped meanwhile (finished, cancelled, swapped) keeps its row as it is. */
  private recordFailure(r: TaskRun, message: string): void {
    logger(`task ${r.row.id}`).error(message);
    if (r.stopped) return;
    r.failures++;
    if (r.failures < MAX_CONSECUTIVE_FAILURES) {
      this.deps.store.setTaskStatus(r.row.id, "active", message);
      return;
    }
    this.stop(r, "error", `failed ${r.failures} times in a row; last error: ${message}`);
    this.deps.onFailure?.(r.row, message);
  }

  /** Ends a task for good, recording why, and saves its state (unless `save` is false: its setup just failed to). */
  private stop(r: TaskRun, status: Exclude<TaskStatus, "active">, error: string | null = null, save = true): void {
    if (r.stopped) return;
    this.halt(r);
    if (save) this.saveOnLeaving(r);
    this.setStatus(r.row.id, status, error);
  }

  /** Records a task's new status and announces it. (Starting or updating a task announces "active" itself.) */
  private setStatus(id: string, status: TaskStatus, error: string | null = null): void {
    this.deps.store.setTaskStatus(id, status, error);
    bus.emit("task.status", { id, status, error });
  }

  /** Removes a task's listeners and timers and forgets it, without touching its database row. */
  private halt(r: TaskRun): void {
    r.clear();
    if (this.running.get(r.row.id) === r) this.running.delete(r.row.id);
  }

  private newId(): string {
    for (;;) {
      const id = `t${Math.random().toString(36).slice(2, 6)}`;
      if (!this.deps.store.getTask(id)) return id;
    }
  }
}

/**
 * Runs a task's callback to its end and says what it threw, as text, or null if nothing. Call it as the task's owner:
 * awaiting what the callback returns (a thenable's then) and describing what it threw (getters, inspect hooks) run the
 * task's own code, so they happen right here, inside the owner's context, never after it.
 */
async function outcomeOf<A extends unknown[]>(fn: (...args: A) => unknown, args: A): Promise<string | null> {
  try {
    await fn(...args);
    return null;
  } catch (err) {
    return formatError(err);
  }
}

/**
 * Whether a running task is failing: its latest run threw. (The count resets when a run succeeds;
 * the row's last_error doesn't, so it can't tell on its own.)
 */
export function isFailing(t: Pick<TaskSummary, "failures">): boolean {
  return !!t.failures;
}

/** A message's id for a log line: a Discord id, or "?" for anything else (a faked one's id is the faker's text). */
function messageId(message: unknown): string {
  const id = (message as { id?: unknown } | null)?.id;
  return isDiscordId(id) ? id : "?";
}

function summarize(row: TaskRow): TaskSummary {
  return { id: row.id, description: row.description, ownerId: row.owner_id, guildId: row.guild_id };
}

/** Keeps the tasks of server `guildId` (and any with none); keeps everything if no server is given. */
function inGuild(guildId: string | null | undefined) {
  return (t: TaskSummary) => sharesServer(guildId, t.guildId);
}
