import type { CodeEntry, Store } from "../../db/index.ts";
import { unescapeFenceTags } from "../../util/fence.ts";
import { logger } from "../../util/log.ts";

/**
 * Code as Claude hands it to run_code, create_task or update_task, made plain before it's checked, recorded or run: Herald
 * shows Claude code fenced (read_task, a follow-up's), escaping `<` and `>` around its tags' names, and Claude may copy
 * the escapes in. Undone as the panel's code features undo them (admin/ai/coding.ts), so decrees and the panel agree.
 */
export function plainCode(code: string): string {
  return unescapeFenceTags(code);
}

/**
 * Records code a decree ran on its command row (for `code`, `history` and follow-ups)
 * and logs it: what ran at info, the code itself at debug.
 */
export function recordCode(store: Store, commandId: number, entry: CodeEntry): void {
  store.appendCommandCode(commandId, entry);
  const log = logger(`cmd ${commandId}`);
  log.info(`${entry.tool}: ${entry.description}`);
  log.debug(entry.code);
}
