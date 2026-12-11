import type { Store } from "../db/index.ts";
import { isDiscordId } from "../util/snowflake.ts";

/** Someone the court changes for: their id and the name the court lists them by. */
export interface CourtPerson {
  id: string;
  name: string;
}

/** A person as every line of court news names them: their name, and their mention to tell two of that name apart. */
const named = ({ id, name }: CourtPerson) => `${name} (<@${id}>)`;

/**
 * How appointing and dismissing read, wherever it's done in Discord (the `add`/`remove … court` built-ins and manage_court),
 * one sentence shape each, naming the person alike. (The panel words its own, to match.)
 */
export const courtNews = {
  appointed: (p: CourtPerson) => `${named(p)} is now in the court.`,
  /** (Appointing them again lists them under the name given: `renamedFrom` is the one it replaced, if it changed.) */
  already: (p: CourtPerson, renamedFrom?: string) =>
    `${named(p)} is already in the court${renamedFrom ? ` (now listed as ${p.name}, not ${renamedFrom})` : ""}.`,
  dismissed: (p: CourtPerson, cancelled: number) =>
    `${named(p)} is no longer in the court.${cancelled ? ` Cancelled ${cancelled} of their task(s).` : ""}`,
  notIn: (p: CourtPerson) => `${named(p)} isn't in the court.`,
};

/** What dismissing a courtier needs of the tasks: cancelling theirs (the TaskManager does). */
export interface CourtierTasks {
  cancelOwnedBy(userId: string): number;
}

/**
 * Appoints a courtier (or renames one already in the court), as `add … to the court`, manage_court and the panel do:
 * only a Discord user id, never a bot nor the monarch. Returns why not, or whether they're new to the court.
 */
export function appointCourtier(
  store: Pick<Store, "getCourtier" | "addCourtier">,
  monarchId: string,
  user: { id: string; name: string; bot: boolean },
): { changed: boolean; renamedFrom?: string } | string {
  if (!isDiscordId(user.id)) return "That isn't a Discord user id.";
  if (user.bot) return "Bots cannot join the court.";
  if (user.id === monarchId) return "You are the monarch; the court serves you.";
  const already = store.getCourtier(user.id);
  store.addCourtier(user.id, user.name);
  if (!already) return { changed: true };
  return already.name === user.name ? { changed: false } : { changed: false, renamedFrom: already.name };
}

/** Dismisses a courtier and cancels their tasks. Returns how many tasks were cancelled, or null if they weren't in the court. */
export function dismissCourtier(
  { store, tasks }: { store: Pick<Store, "removeCourtier">; tasks: CourtierTasks },
  userId: string,
): number | null {
  if (!store.removeCourtier(userId)) return null;
  return tasks.cancelOwnedBy(userId);
}
