/**
 * A user's history as one list, newest first: their messages to Herald, their decrees, and the DMs Herald
 * sent them, with a message and the decree it gave shown once.
 */
import type { DecreeSummary, InboundRow, OutboundDmRow } from "$api";

export type TimelineItem =
	| { kind: "message"; at: number; message: InboundRow; decree?: DecreeSummary }
	| { kind: "decree"; at: number; decree: DecreeSummary }
	| { kind: "dm"; at: number; dm: OutboundDmRow };

export interface History {
	messages: InboundRow[];
	decrees: DecreeSummary[];
	dms: OutboundDmRow[];
}

/** How many of each the API sends (its RECENT): a list this long may have been cut short. */
export const RECENT = 50;

/** A stable key for an item, for keyed lists. */
export function itemKey(item: TimelineItem): string {
	if (item.kind === "message") return `message-${item.message.id}`;
	if (item.kind === "decree") return `decree-${item.decree.id}`;
	return `dm-${item.dm.id}`;
}

/**
 * Merges the lists. When any came cut short, the merge stops at the newest of the cut lists' oldest
 * entries: before that, a cut list has gaps (a decree without the message that gave it, a missing reply).
 */
export function timeline({ messages, decrees, dms }: History, limit = RECENT): TimelineItem[] {
	const byId = new Map(decrees.map((d) => [d.id, d]));
	const told = new Set<number>();
	const items: TimelineItem[] = messages.map((message) => {
		const decree = message.command_id === null ? undefined : byId.get(message.command_id);
		if (decree) told.add(decree.id);
		return { kind: "message", at: message.at, message, decree };
	});
	for (const decree of decrees) if (!told.has(decree.id)) items.push({ kind: "decree", at: decree.at, decree });
	for (const dm of dms) items.push({ kind: "dm", at: dm.at, dm });
	items.sort((a, b) => b.at - a.at);
	const cut = [messages, decrees, dms].filter((list) => list.length >= limit);
	if (!cut.length) return items;
	const cutoff = Math.max(...cut.map((list) => Math.min(...list.map((x) => x.at))));
	return items.filter((item) => item.at >= cutoff);
}
