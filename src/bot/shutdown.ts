import { log } from "../util/log.ts";
import type { Herald } from "./herald.ts";

/** How long a shutdown may take before Herald exits anyway. */
const FORCE_EXIT_MS = 10_000;

/** Something to stop before Herald itself, such as the admin panel or a timer. */
export type Stopper = () => void | Promise<void>;

/**
 * Stops Herald cleanly: the stoppers run first (one failing doesn't stop the rest), then running
 * tasks are paused (state saved, still active, so the next boot restores them), and the Discord
 * connection and the database are closed. Returns how many tasks were paused. Decrees still running
 * are cut off.
 */
export async function shutdown(herald: Pick<Herald, "tasks" | "client" | "store">, stoppers: Stopper[] = []): Promise<number> {
  for (const stop of stoppers) {
    try {
      await stop();
    } catch (err) {
      log.error("A stopper failed during shutdown", err);
    }
  }
  const paused = herald.tasks.pauseAll();
  await herald.client.destroy();
  herald.store.db.close();
  return paused;
}

/** Shuts down on SIGINT or SIGTERM. A second signal, or a shutdown that hangs, exits at once. `stoppers` may grow until then. */
export function exitOnSignals(herald: Herald, stoppers: Stopper[] = []): void {
  let stopping = false;
  const onSignal = async (signal: NodeJS.Signals) => {
    if (stopping) {
      log.warn(`${signal} again: exiting now.`);
      process.exit(1);
    }
    stopping = true;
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
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, (s) => void onSignal(s));
}
