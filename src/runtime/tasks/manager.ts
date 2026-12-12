import { AsyncLocalStorage } from "node:async_hooks";
import { type Chain, currentChain, inChain, outsideActing, START } from "../../court/index.ts";
import type { TaskRow, TaskStatus } from "../../db/index.ts";
import { describeError, errorLine, formatError } from "../../util/errors.ts";
import { bus } from "../../util/events.ts";
import { logger, workLogger, workScope } from "../../util/log.ts";
import { type RunResult, runCode } from "../sandbox.ts";
import { droppedLine, HERALD_EVENT, payloadJson, sentName, TaskBus } from "./bus.ts";
import { decreed } from "./chain.ts";
import { CommandClaims } from "./commands.ts";
import { fromOtherGuild, involvesBot, sharesServer } from "./events.ts";
import { hearHeraldPost, PostOrigins } from "./posts.ts";
import type { TaskPulse } from "./pulse.ts";
import { isPlainObject, TaskRun } from "./run.ts";
import type { TaskApi, TaskChange, TaskManagerDeps, TaskSummary, TaskUpdate } from "./types.ts";

const MAX_CONSECUTIVE_FAILURES = 5;

/** A handler or timer run, live until what it returned settles: what it leaves behind carries the token, by then dead. */
interface HandlerRun {
  readonly run: TaskRun;
  live: boolean;
}

/** Why a task the last boot froze on isn't restored (its last_error, and the "On waking" DMs). */
const frozeAtBoot = (id: string) =>
  `Herald froze while starting this task last time, so it wasn't restored (see its code with \`code ${id}\`).`;

/** Why empty setup code fails, however it's given (the panel refuses it before this, in the same words). */
export const EMPTY_TASK_CODE = "The code is empty: a task needs setup code to do anything.";

/** The deps with what only tests leave out filled in. */
type Deps<Ctx> = TaskManagerDeps<Ctx> & Required<Pick<TaskManagerDeps<Ctx>, "ownsWebhook" | "posts" | "runAs" | "builtinUsage">>;

/** Persistent tasks: creates, restores, updates and stops them, keeping the database in step. */
export class TaskManager<Ctx = unknown> implements TaskApi {
  private running = new Map<string, TaskRun>();
  private restoreInProgress = false;
  private readonly deps: Deps<Ctx>;
  /**
   * Tasks' events (and Herald's) go on a bus of their own, so the Discord client can't fake one. A delivery leaves its
   * sender's log scope and whoever acts for it: the listener's run sets its own.
   */
  private readonly taskBus = new TaskBus((fn) => workScope.exit(() => outsideActing(fn)));
  /** The handler or timer run the running code is part of; none in setup, a decree's code or Herald's work (handlerOf). */
  private readonly handling = new AsyncLocalStorage<HandlerRun>();
  private readonly heraldPost: ReturnType<typeof hearHeraldPost>;
  /** The command phrases running tasks claim (task.command), and whose a command is. */
  private readonly claims: CommandClaims;

  constructor(deps: TaskManagerDeps<Ctx>) {
    this.deps = {
      ...deps,
      ownsWebhook: deps.ownsWebhook ?? (() => false),
      posts: deps.posts ?? new PostOrigins(), // knows no poster, so no post of Herald's is heard
      runAs: deps.runAs ?? ((_row, fn) => fn()),
      builtinUsage: deps.builtinUsage ?? (() => null),
    };
    this.heraldPost = hearHeraldPost(this.deps.posts, {
      botId: deps.botId,
      ownsWebhook: this.deps.ownsWebhook,
      warn: (taskId, line) => this.warnFor(taskId, line),
    });
    this.claims = new CommandClaims(this.deps.builtinUsage);
  }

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
   * Sends Herald's own event "herald:<name>" to server `guildId`'s listening tasks (every server's, if null), as a task's
   * event is sent. The task whose code made Herald send it (by setting a status, say) doesn't hear it, as a task never
   * hears its own, and says on its console if it's dropped. Throws if the name or payload is bad.
   */
  emitHerald(name: string, payload: unknown, guildId: string | null): void {
    const event = { name: sentName(HERALD_EVENT, name), taskId: null, ownerId: null, guildId, at: Date.now() };
    const { task } = currentChain();
    if (this.taskBus.send(event, payloadJson(payload), task) === "dropped") this.warnFor(task, droppedLine(event.name));
  }

  /**
   * The running task whose command `text` is (task.command), given in server `guildId`: its id, and how to have it answer
   * `message`, the Discord message that gave it, in a run of its own that begins a chain, as a Discord event's does. Null
   * if it's no task's command, a built-in's included (see commands.ts).
   */
  claimFor(text: string, guildId: string | null): { taskId: string; answer(message: unknown): Promise<void> } | null {
    const found = this.claims.find(text, guildId);
    if (!found) return null;
    const { claim, rest } = found;
    return { taskId: claim.taskId, answer: (message) => claim.answer(START, message, rest) };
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
   * Runs every active task's setup code again, at boot. Each task is recorded as it's set up: setup stuck in a loop
   * freezes the process, so a record still there on the next boot names the task that froze Herald, and it's skipped.
   */
  async restoreAll(): Promise<{ restored: number; failed: { row: TaskRow; error: string }[] }> {
    this.restoreInProgress = true;
    try {
      const failed: { row: TaskRow; error: string }[] = [];
      let restored = 0;
      const froze = this.deps.store.restoringTask();
      for (const row of this.deps.store.activeTasks()) {
        if (row.id === froze) {
          const error = frozeAtBoot(row.id);
          this.setStatus(row.id, "error", error);
          failed.push({ row, error });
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
        // Read again: the rows were read before any started, and a dormant one may have been renamed or cancelled since.
        const current = this.deps.store.getTask(row.id);
        if (current?.status !== "active") continue;
        const result = await this.start(current, ctx);
        if (result.ok) restored++;
        else failed.push({ row: current, error: result.error!.message });
      }
      this.deps.store.setRestoringTask(null);
      return { restored, failed };
    } finally {
      this.restoreInProgress = false;
    }
  }

  /**
   * Whether restoreAll is running now (the database's record outlives a boot that froze). It reads each row again just
   * before starting it (so a rename holds); the panel still holds code saves to dormant tasks until it's done.
   */
  get restoring(): boolean {
    return this.restoreInProgress;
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
   * Task `id`'s row when the code running now is a live handler or timer run of that task as it runs now (not of code it
   * ran before an update or cancel); null anywhere else. For what only a task's handlers may do (ctx.decree).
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
    return this.cancelWhere((row) => row.owner_id === userId);
  }

  /** Cancels every active task, or every one in a server if `guildId` is given. */
  cancelAll(guildId?: string | null): number {
    return this.cancelWhere((row) => sharesServer(guildId, row.guild_id));
  }

  /** Cancels every active task (running or dormant) that `pred` picks; returns how many. */
  private cancelWhere(pred: (row: TaskRow) => boolean): number {
    const ids = this.deps.store
      .activeTasks()
      .filter(pred)
      .map((row) => row.id);
    for (const id of ids) this.cancel(id);
    return ids.length;
  }

  /** Stops every running task without ending it (state saved, rows active), to be restored on the next boot. At shutdown. */
  pauseAll(): number {
    this.deps.store.setRestoringTask(null); // a clean stop mid-restore isn't a freeze
    const runs = [...this.running.values()];
    for (const r of runs) {
      this.saveOnLeaving(r);
      this.halt(r);
      this.releaseCommands(r.row.id);
    }
    return runs.length;
  }

  /**
   * Renames an active task (running or dormant), and nothing runs. The running row is renamed with the stored one, as an
   * update or restart builds on it: renaming only the store would see the old name written back.
   */
  rename(id: string, description: string): void {
    this.deps.store.renameTask(id, description);
    const run = this.running.get(id);
    if (run) run.row.description = description;
  }

  /**
   * Swaps a running task's code, keeping its id, owner and progress, and runs the new setup with the ctx a restart would
   * get. If it fails, the previous code and state go back in, so a bad edit never loses a task. Null if it isn't running.
   * Events and commands that arrive during the swap are missed, but its commands stay the task's throughout: no other
   * task can take one while a setup runs, so the old code gets back what it had if the new fails.
   */
  async update(id: string, change: TaskChange): Promise<TaskUpdate | null> {
    const old = this.running.get(id);
    if (!old) return null;
    const next: TaskRow = {
      ...old.row,
      code: change.code,
      written_by_task: change.writtenByTask ?? old.row.written_by_task, // once written by a task's decree, always so
    };
    const ctx = await this.deps.taskCtx(next);
    if (this.running.get(id) !== old) return null; // cancelled or swapped while the context was loading

    // The old task keeps handling events through the wait. Snapshot both the rollback and the new state at the swap.
    this.saveOnLeaving(old);
    const previous: TaskRow = { ...old.row, state: old.savedState, last_error: this.deps.store.getTask(id)?.last_error ?? null };
    const kept: unknown = JSON.parse(old.savedState);
    next.state = JSON.stringify({ ...(isPlainObject(kept) ? kept : {}), ...change.state });
    next.description = change.description ?? old.row.description;
    this.halt(old);
    try {
      const { run, result, finished } = await this.launch(next, ctx);
      // A setup may finish itself. A cancellation or another swap, however, supersedes both commit and rollback.
      if (run.stopped && !finished) return null;
      if (result.ok) {
        this.deps.store.updateTask(id, { code: next.code, description: next.description, writtenByTask: next.written_by_task });
        this.announceActive(run, null);
        return { result, rolledBack: false };
      }
      // The failed setup may have finished the task or saved state: put the row back too (starting the previous code
      // saves its state again; if even that fails, the dead row keeps what the failed setup saved).
      this.halt(run);
      this.deps.store.setTaskStatus(id, "active", previous.last_error);
      // Its stored name, which a failed update never writes: the old one, or a rename's made meanwhile.
      await this.start({ ...previous, description: this.deps.store.getTask(id)?.description ?? previous.description }, ctx);
      return { result, rolledBack: true };
    } finally {
      // Once it has settled, what the code running now (the new, or the old put back) didn't claim again goes.
      this.releaseCommands(id);
    }
  }

  /** Runs a task's setup code and marks it errored if that fails. */
  private async start(row: TaskRow, ctx: Ctx): Promise<RunResult> {
    const { run, result, unsaveable } = await this.launch(row, ctx);
    if (result.ok) {
      this.announceActive(run, row.last_error);
      return result;
    }
    const error = `setup failed: ${errorLine(result.error!)}`;
    logger(`task ${row.id}`).warn(error);
    this.stop(run, "error", error, !unsaveable); // a state that couldn't be saved just now isn't tried again
    return result;
  }

  /** Announces a task whose setup worked as active, unless the setup called task.done() (stop() announced that). */
  private announceActive(run: TaskRun, error: string | null): void {
    if (run.stopped) return;
    bus.emit("task.status", { id: run.row.id, status: "active", error });
  }

  /**
   * Registers a task as running, runs its setup and saves the state it leaves, leaving a failure to the caller. A setup
   * whose state can't be saved has failed: the database would never hold what the task runs with.
   */
  private async launch(row: TaskRow, ctx: Ctx): Promise<{ run: TaskRun; result: RunResult; unsaveable?: true; finished?: boolean }> {
    let finished = false;
    const run: TaskRun = new TaskRun(row, this.deps.client, this.taskBus, {
      guard: (fn) => this.guard(run, fn),
      ignore: (args) => involvesBot(args, this.deps.botId(), this.deps.ownsWebhook) || fromOtherGuild(args, row.guild_id),
      heraldPost: (args, deliver) => this.heraldPost(run, args, deliver),
      timerChain: () => (this.handling.getStore()?.run === run ? currentChain() : START),
      claim: (phrase, answer) => this.claims.claim({ phrase, taskId: row.id, guildId: row.guild_id, run, answer }),
      save: () => {
        const unsaved = this.persistState(run);
        if (unsaved) throw new Error(unsaved);
      },
      done: () => {
        if (run.stopped) return;
        finished = true;
        this.stop(run, "done");
      },
    });
    this.running.set(row.id, run);
    // Empty code parses and runs, but a task of it would do nothing: its setup fails, whoever gave it (Claude, a restore).
    if (!row.code.trim()) return { run, result: { ok: false, logs: [], ms: 0, error: { name: "Error", message: EMPTY_TASK_CODE } } };
    // Setup runs on the chain it's set up in, so setting up a task is no way round the hop limit nor the decree rule, and
    // is never a handler run (handlerOf).
    const result = await this.handling.exit(() =>
      inChain(this.chainOf(row, currentChain()), row.id, () =>
        this.runAs(row, () => runCode(row.code, { ctx, task: run.handle }, { onLog: run.output.write })),
      ),
    );
    if (!result.ok || run.stopped) return { run, result, finished }; // (a setup that called task.done() saved as it stopped)
    const unsaved = this.persistState(run, true);
    if (!unsaved) return { run, result };
    const failed: RunResult = { ok: false, logs: result.logs, ms: result.ms, error: { name: "Error", message: unsaved } };
    return { run, result: failed, unsaveable: true };
  }

  /**
   * Wraps a task callback: skips it once stopped, runs it as the owner (see outcomeOf), saves state, times it and counts
   * failures. It keeps the async context it's called in, so a courtier's code that fires an event stays the courtier's.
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
      const failures = r.ran(error === null);
      if (bus.listening("task.run")) bus.emit("task.run", { id: r.row.id, ms: performance.now() - started, ok: error === null, error });
      if (error !== null) this.recordFailure(r, error, failures);
    };
    return (chain: Chain, ...args: A): Promise<void> => {
      const handler: HandlerRun = { run: r, live: true };
      return inChain(this.chainOf(r.row, chain), r.row.id, () => this.handling.run(handler, () => run(handler, ...args)));
    };
  }

  /** The chain a run of `row`'s code goes on: marked decreed if a task's decree wrote its code, so it never sets one off. */
  private chainOf(row: TaskRow, chain: Chain): Chain {
    return row.written_by_task ? decreed(chain) : chain;
  }

  /** Writes a warning on task `taskId`'s console if it's running (held to its line limits), else in Herald's log. */
  private warnFor(taskId: string | null, line: string): void {
    const run = taskId ? this.running.get(taskId) : undefined;
    if (run) run.output.write("warn", line);
    else workLogger().warn(line);
  }

  private runAs<T>(row: TaskRow, fn: () => T): T {
    return workScope.run(`task ${row.id}`, () => this.deps.runAs(row, fn));
  }

  /**
   * Writes a task's state if it changed since it was last written (whatever it is, if `force`). It's made JSON as the
   * owner: a getter or toJSON in it is the task's code, never to run as whoever saves it. Never throws: says why it
   * couldn't save (the last saved state stays), or null once saved.
   */
  private persistState(r: TaskRun, force = false): string | null {
    const state = this.runAs(r.row, () => r.stateJson());
    if ("error" in state) return state.error;
    if (state.json === r.savedState && !force) return null;
    this.deps.store.saveTaskStateJson(r.row.id, state.json);
    r.saved(state.json);
    return null;
  }

  /**
   * Saves a task's state as it stops, pauses or is swapped, changed or not (an update whose setup finished at once is
   * saved only here). If it can't be, it says so and stopping goes on: a cancelled task must never stay active.
   */
  private saveOnLeaving(r: TaskRun): void {
    const unsaved = this.persistState(r, true);
    if (unsaved) logger(`task ${r.row.id}`).warn(`${unsaved}; the last saved state stays`);
  }

  /** Logs a failed run, the `failures`th in a row; a run that has stopped meanwhile keeps its row as it is. */
  private recordFailure(r: TaskRun, message: string, failures: number): void {
    logger(`task ${r.row.id}`).error(message);
    if (r.stopped) return;
    if (failures < MAX_CONSECUTIVE_FAILURES) {
      this.deps.store.setTaskStatus(r.row.id, "active", message);
      return;
    }
    this.stop(r, "error", `failed ${failures} times in a row; last error: ${message}`);
    this.deps.onFailure?.(r.row, message);
  }

  /** Ends a task for good, recording why, and saves its state (unless `save` is false: its setup just failed to). */
  private stop(r: TaskRun, status: Exclude<TaskStatus, "active">, error: string | null = null, save = true): void {
    if (r.stopped) return;
    this.halt(r);
    this.releaseCommands(r.row.id);
    if (save) this.saveOnLeaving(r);
    this.setStatus(r.row.id, status, error);
  }

  /** Records a task's new status and announces it. (Starting or updating a task announces "active" itself.) */
  private setStatus(id: string, status: TaskStatus, error: string | null = null): void {
    this.deps.store.setTaskStatus(id, status, error);
    bus.emit("task.status", { id, status, error });
  }

  /**
   * Removes a task's listeners and timers and forgets it, without touching its database row. Its commands stay the task's
   * until releaseCommands, so an update can hold them across its swap.
   */
  private halt(r: TaskRun): void {
    r.clear();
    if (this.running.get(r.row.id) === r) this.running.delete(r.row.id);
  }

  /** Lets go of task `id`'s commands, but those its running code claims (none once it has stopped). */
  private releaseCommands(id: string): void {
    this.claims.release(id, this.running.get(id));
  }

  private newId(): string {
    for (;;) {
      const id = `t${Math.random().toString(36).slice(2, 6)}`;
      if (!this.deps.store.getTask(id)) return id;
    }
  }
}

/**
 * Runs a task's callback to its end and says what it threw, or null. Call it as the owner: awaiting a thenable and
 * describing a throw run the task's own code, so they must happen inside the owner's context.
 */
async function outcomeOf<A extends unknown[]>(fn: (...args: A) => unknown, args: A): Promise<string | null> {
  try {
    await fn(...args);
    return null;
  } catch (err) {
    return formatError(err);
  }
}

function summarize(row: TaskRow): TaskSummary {
  return { id: row.id, description: row.description, ownerId: row.owner_id, guildId: row.guild_id };
}

/** Keeps the tasks of server `guildId` (and any with none); keeps everything if no server is given. */
function inGuild(guildId: string | null | undefined) {
  return (t: TaskSummary) => sharesServer(guildId, t.guildId);
}
