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

/** A stable key for an item, for keyed lists. */
export function itemKey(item: TimelineItem): string {
	if (item.kind === "message") return `message-${item.message.id}`;
	if (item.kind === "decree") return `decree-${item.decree.id}`;
	return `dm-${item.dm.id}`;
}

/** Merges the lists, newest first. Herald sends them reaching back to the same time, so nothing is missing its pair. */
export function timeline({ messages, decrees, dms }: History): TimelineItem[] {
	const byId = new Map(decrees.map((d) => [d.id, d]));
	const told = new Set<number>();
	const items: TimelineItem[] = messages.map((message) => {
		const decree = message.command_id === null ? undefined : byId.get(message.command_id);
		if (decree) told.add(decree.id);
		return { kind: "message", at: message.at, message, decree };
	});
	for (const decree of decrees) if (!told.has(decree.id)) items.push({ kind: "decree", at: decree.at, decree });
	for (const dm of dms) items.push({ kind: "dm", at: dm.at, dm });
	return items.sort((a, b) => b.at - a.at);
}

/** Stretches of history, newest first, as one (each list concatenated). */
export function joined(pages: History[]): History {
	return { messages: pages.flatMap((p) => p.messages), decrees: pages.flatMap((p) => p.decrees), dms: pages.flatMap((p) => p.dms) };
}
