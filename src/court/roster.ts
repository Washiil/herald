import type { Store } from "../db/index.ts";
import { isDiscordId } from "../util/snowflake.ts";

/** What dismissing a courtier needs of the tasks: cancelling theirs (the TaskManager does). */
export interface CourtierTasks {
  cancelOwnedBy(userId: string): number;
}

/**
 * Appoints a courtier (or renames one already in the court), as `add … to the court`, manage_court and the panel do:
 * only a Discord user id, never a bot nor the monarch. Returns why not, or whether they're new to the court.
 */
export function appointCourtier(
  store: Pick<Store, "isCourtier" | "addCourtier">,
  monarchId: string,
  user: { id: string; name: string; bot: boolean },
): { changed: boolean } | string {
  if (!isDiscordId(user.id)) return "That isn't a Discord user id.";
  if (user.bot) return "Bots cannot join the court.";
  if (user.id === monarchId) return "You are the monarch; the court serves you.";
  const already = store.isCourtier(user.id);
  store.addCourtier(user.id, user.name);
  return { changed: !already };
}

/** Dismisses a courtier and cancels their tasks. Returns how many tasks were cancelled, or null if they weren't in the court. */
export function dismissCourtier(
  { store, tasks }: { store: Pick<Store, "removeCourtier">; tasks: CourtierTasks },
  userId: string,
): number | null {
  if (!store.removeCourtier(userId)) return null;
  return tasks.cancelOwnedBy(userId);
}
