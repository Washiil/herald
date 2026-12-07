import type { CodeEntry, Store } from "../../db/index.ts";
import { logger } from "../../util/log.ts";

/**
 * Records code a decree or order cast ran on its command row (for `code`, `history` and follow-ups)
 * and logs it: what ran at info, the code itself at debug.
 */
export function recordCode(store: Store, commandId: number, entry: CodeEntry): void {
  store.appendCommandCode(commandId, entry);
  const log = logger(`cmd ${commandId}`);
  log.info(`${entry.tool}: ${entry.description}`);
  log.debug(entry.code);
}
