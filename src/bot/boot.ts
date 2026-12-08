import type { Client } from "discord.js";
import type { Store } from "../db/index.ts";
import { errorMessage } from "../util/errors.ts";
import { log } from "../util/log.ts";
import { DAY_MS } from "../util/time.ts";
import type { Herald } from "./herald.ts";

/** How long messages addressed to Herald stay in the inbound log unless told otherwise. */
export const INBOX_RETENTION_DAYS = 30;

export interface ReadyOptions {
  safeMode: boolean;
  /** Days to keep logged inbound messages. */
  inboxRetentionDays?: number;
}

/** On login: start pruning the inbound log, restore persistent tasks (unless in safe mode) and tell the monarch about any that failed. */
export async function onReady(
  herald: Herald,
  client: Client<true>,
  { safeMode, inboxRetentionDays = INBOX_RETENTION_DAYS }: ReadyOptions,
): Promise<void> {
  log.info(`Herald is ready as ${client.user.tag}.`);
  herald.scopeOlderRows();
  keepInboxPruned(herald.store, inboxRetentionDays);
  if (safeMode) {
    log.info("Safe mode: not restoring tasks.");
    return;
  }
  const { restored, failed } = await herald.tasks.restoreAll();
  log.info(`Restored ${restored} task(s); ${failed.length} failed.`);
  if (!failed.length) return;
  await herald.tellUser(
    herald.monarchId,
    `On waking, ${failed.length} task(s) failed to restore:\n${failed.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`,
  );
}

/**
 * Forgets inbound messages older than `days`, now and then once a day; returns the function that stops
 * the daily pruning. The timer never keeps Herald running.
 */
export function keepInboxPruned(store: Store, days: number): () => void {
  const prune = () => {
    try {
      const pruned = store.pruneInbound(Date.now() - days * DAY_MS);
      if (pruned) log.info(`Pruned ${pruned} inbound message(s) older than ${days} day(s).`);
    } catch (err) {
      log.error(`Could not prune inbound messages: ${errorMessage(err)}`);
    }
  };
  prune();
  const timer = setInterval(prune, DAY_MS).unref();
  return () => clearInterval(timer);
}
