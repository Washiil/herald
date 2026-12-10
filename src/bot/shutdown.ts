import { disconnect, listenAsHerald } from "../court/index.ts";
import { log } from "../util/log.ts";
import type { Herald } from "./herald.ts";

/** How long a shutdown may take before Herald exits anyway. */
const FORCE_EXIT_MS = 10_000;

/** Something to stop before Herald itself, such as the admin panel or a timer. */
export type Stopper = () => void | Promise<void>;

/**
 * Stops Herald cleanly: the stoppers run first (one failing doesn't stop the rest), then statuses stop keeping time (they
 * keep their times; the next boot ends any that ran out meanwhile), running tasks are paused (state saved, still active,
 * so the next boot restores them), and the Discord connection and the database are closed. Returns how many tasks were
 * paused. Decrees still running are cut off, a task's (ctx.decree) as a typed one: its row stays running, and its task's
 * lock (one decree at a time) is only in memory, so it goes too.
 */
export async function shutdown(herald: Pick<Herald, "tasks" | "statuses" | "client" | "store">, stoppers: Stopper[] = []): Promise<number> {
  for (const stop of stoppers) {
    try {
      await stop();
    } catch (err) {
      log.error("A stopper failed during shutdown", err);
    }
  }
  herald.statuses.stop();
  const paused = herald.tasks.pauseAll();
  await disconnect(herald.client);
  herald.store.db.close();
  return paused;
}

/**
 * How soon after the first signal a second one counts as the same Ctrl-C: under `bun start` the
 * terminal signals Herald and `bun run` forwards it as well, a millisecond apart.
 */
const ECHO_MS = 1000;

/** Shuts down on SIGINT or SIGTERM. A second signal, or a shutdown that hangs, exits at once. `stoppers` may grow until then. */
export function exitOnSignals(herald: Herald, stoppers: Stopper[] = []): void {
  let stoppingAt: number | null = null;
  const onSignal = async (signal: NodeJS.Signals) => {
    if (stoppingAt !== null) {
      if (performance.now() - stoppingAt < ECHO_MS) return;
      log.warn(`${signal} again: exiting now.`);
      process.exit(1);
    }
    stoppingAt = performance.now();
    log.info(`${signal}: shutting down.`);
    setTimeout(() => {
      log.error(`Shutdown took over ${FORCE_EXIT_MS / 1000}s; exiting anyway.`);
      process.exit(1);
    }, FORCE_EXIT_MS).unref();
    try {
      const paused = await shutdown(herald, stoppers);
      log.info(`Paused ${paused} task(s); they resume on the next start. Goodbye.`);
      process.exit(0);
    } catch (err) {
      log.error("Shutdown failed", err);
      process.exit(1);
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) listenAsHerald(process, signal, (s: NodeJS.Signals) => void onSignal(s));
}
