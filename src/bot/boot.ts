import type { Client } from "discord.js";
import type { Store } from "../db/index.ts";
import { errorMessage } from "../util/errors.ts";
import { log } from "../util/log.ts";
import { DAY_MS } from "../util/time.ts";
import type { Herald } from "./herald.ts";

/**
 * On login: restore persistent tasks (unless in safe mode) and tell the monarch about any that failed. Then statuses start
 * keeping time: those whose time ran out while Herald was down end now, after the tasks that would hear it are back
 * (in safe mode too, with tasks dormant).
 */
export async function onReady(herald: Herald, client: Client<true>, { safeMode }: { safeMode: boolean }): Promise<void> {
  log.info(`Herald is ready as ${client.user.tag}.`);
  herald.scopeOlderRows();
  if (safeMode) {
    log.info("Safe mode: not restoring tasks.");
    herald.statuses.start();
    return;
  }
  const { restored, failed } = await herald.tasks.restoreAll();
  log.info(`Restored ${restored} task(s); ${failed.length} failed.`);
  herald.statuses.start();
  if (!failed.length) return;
  await herald.tellUser(
    herald.monarchId,
    `On waking, ${failed.length} task(s) failed to restore:\n${failed.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`,
  );
}

/**
 * Forgets logged messages (to Herald and its DMs) older than `days`, now and then once a day; returns the function that stops
 * the daily pruning. The timer never keeps Herald running.
 */
export function keepInboxPruned(store: Store, days: number): () => void {
  const prune = () => {
    try {
      const pruned = store.pruneMessages(Date.now() - days * DAY_MS);
      if (pruned) log.info(`Pruned ${pruned} logged message(s) older than ${days} day(s).`);
    } catch (err) {
      log.error(`Could not prune logged messages: ${errorMessage(err)}`);
    }
  };
  prune();
  const timer = setInterval(prune, DAY_MS).unref();
  return () => clearInterval(timer);
}
