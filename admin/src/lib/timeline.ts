/** A user's history as one list, newest first: their messages to Herald and their decrees, with a message and the decree it gave shown once. */
import type { DecreeSummary, InboundRow } from "$api";

export type TimelineItem =
	| { kind: "message"; at: number; message: InboundRow; decree?: DecreeSummary }
	| { kind: "decree"; at: number; decree: DecreeSummary };

/** How many of each the API sends (its RECENT): a list this long may have been cut short. */
export const RECENT = 50;

/**
 * Merges the two lists. When either came cut short, the merge stops at the newer of their oldest
 * entries: before that, one list has gaps (a decree without the message that gave it).
 */
export function timeline(messages: InboundRow[], decrees: DecreeSummary[], limit = RECENT): TimelineItem[] {
	const byId = new Map(decrees.map((d) => [d.id, d]));
	const told = new Set<number>();
	const items: TimelineItem[] = messages.map((message) => {
		const decree = message.command_id === null ? undefined : byId.get(message.command_id);
		if (decree) told.add(decree.id);
		return { kind: "message", at: message.at, message, decree };
	});
	for (const decree of decrees) if (!told.has(decree.id)) items.push({ kind: "decree", at: decree.at, decree });
	items.sort((a, b) => b.at - a.at);
	if (messages.length < limit && decrees.length < limit) return items;
	const oldest = (list: { at: number }[]) => (list.length ? Math.min(...list.map((x) => x.at)) : Number.NEGATIVE_INFINITY);
	const cutoff = Math.max(oldest(messages), oldest(decrees));
	return items.filter((item) => item.at >= cutoff);
}
