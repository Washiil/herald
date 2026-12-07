import { log } from "../util/log.ts";
import type { Herald } from "./herald.ts";

/** How long a shutdown may take before Herald exits anyway. */
const FORCE_EXIT_MS = 10_000;

/**
 * Stops Herald cleanly: running tasks are paused (state saved, still active, so the next boot
 * restores them), the Discord connection is closed and the database is closed. Returns how many
 * tasks were paused. Decrees still running are cut off.
 */
export async function shutdown(herald: Pick<Herald, "tasks" | "client" | "store">): Promise<number> {
  const paused = herald.tasks.pauseAll();
  await herald.client.destroy();
  herald.store.db.close();
  return paused;
}

/** Shuts down on SIGINT or SIGTERM. A second signal, or a shutdown that hangs, exits at once. */
export function exitOnSignals(herald: Herald): void {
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
      const paused = await shutdown(herald);
      log.info(`Paused ${paused} task(s); they resume on the next start. Goodbye.`);
      process.exit(0);
    } catch (err) {
      log.error("Shutdown failed", err);
      process.exit(1);
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, (s) => void onSignal(s));
}
