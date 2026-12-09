/**
 * A user's history (their messages, decrees and the DMs Herald sent them) a page at a time. Each list is read up to a
 * limit, so one that comes back full may have more: where it ends, the others might go further back, and showing them
 * would leave gaps (a decree without the message that gave it, a missing reply). So a page ends where every full list
 * still reaches, and the next page starts there.
 */
import type { CommandRow, InboundRow, OutboundDmRow } from "../db/index.ts";

export interface HistoryLists {
  messages: InboundRow[];
  decrees: CommandRow[];
  dms: OutboundDmRow[];
}

/** The lists cut to what's complete, and the time the next page goes back from (null when there's no more). */
export function evenPage(lists: HistoryLists, limit: number): { lists: HistoryLists; older: number | null } {
  const all = [lists.messages, lists.decrees, lists.dms];
  const full = all.filter((list) => list.length >= limit);
  if (!full.length) return { lists, older: null };
  const older = Math.max(...full.map((list) => Math.min(...list.map((x) => x.at))));
  const keep = <T extends { at: number }>(list: T[]) => list.filter((x) => x.at >= older);
  return { lists: { messages: keep(lists.messages), decrees: keep(lists.decrees), dms: keep(lists.dms) }, older };
}
