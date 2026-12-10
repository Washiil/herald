import { type Client, Events } from "discord.js";
import { fromDiscord, listenAsHerald, releaseListener } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import { errorMessage } from "../util/errors.ts";
import { log } from "../util/log.ts";
import { DAY_MS } from "../util/time.ts";
import type { Herald } from "./herald.ts";

/**
 * On login: restore persistent tasks (unless in safe mode) and tell the monarch about any that failed, and each courtier
 * about their own (as a task switched off is told to both). Then statuses start keeping time: those whose time ran out
 * while Herald was down end now, after the tasks that would hear it are back (in safe mode too, with tasks dormant, and
 * even if restoring them failed, so statuses never stop running out).
 */
export async function onReady(herald: Herald, client: Client<true>, { safeMode }: { safeMode: boolean }): Promise<void> {
  log.info(`Herald is ready as ${client.user.tag}.`);
  herald.scopeOlderRows();
  if (safeMode) {
    log.info("Safe mode: not restoring tasks.");
    herald.statuses.start();
    return;
  }
  const { restored, failed } = await herald.tasks.restoreAll().finally(() => herald.statuses.start());
  log.info(`Restored ${restored} task(s); ${failed.length} failed.`);
  if (!failed.length) return;
  const report = (lines: typeof failed) =>
    `On waking, ${lines.length} task(s) failed to restore:\n${lines.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`;
  const owners = new Set(failed.flatMap((f) => (f.row.owner_id && f.row.owner_id !== herald.monarchId ? [f.row.owner_id] : [])));
  await Promise.all([
    herald.tellUser(herald.monarchId, report(failed)),
    ...[...owners].map((owner) => herald.tellUser(owner, report(failed.filter((f) => f.row.owner_id === owner)))),
  ]);
}

/**
 * Runs `fn` when Discord says the client is ready, the first time only. A ready that running code fires
 * (ctx.client.emit, say from a task the panel started before Discord was ready) is ignored, and doesn't use up the real
 * one: restoring tasks again would start each a second time.
 */
export function onFirstReady(client: Client, fn: (ready: Client<true>) => unknown): void {
  const listener = (ready: Client<true>) => {
    if (!fromDiscord()) return;
    releaseListener(client, Events.ClientReady, listener);
    void fn(ready);
  };
  listenAsHerald(client, Events.ClientReady, listener);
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
