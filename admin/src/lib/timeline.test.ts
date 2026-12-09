import { expect, test } from "bun:test";
import type { DecreeSummary, InboundRow, OutboundDmRow } from "$api";
import { itemKey, joined, timeline } from "./timeline.ts";

const message = (id: number, at: number, commandId: number | null = null) => ({ id, at, command_id: commandId, text: `m${id}` }) as InboundRow;
const decree = (id: number, at: number) => ({ id, at, text: `d${id}` }) as DecreeSummary;
const dm = (id: number, at: number) => ({ id, at, text: `r${id}`, files: 0 }) as OutboundDmRow;
const keys = (items: ReturnType<typeof timeline>) =>
	items.map((i) => (i.kind === "message" && i.decree ? `${itemKey(i)}+decree-${i.decree.id}` : itemKey(i)));

test("messages, decrees and Herald's DMs merge newest first, and a decree given by a listed message is shown with it, once", () => {
	const items = timeline({
		messages: [message(1, 100), message(2, 300, 7)],
		decrees: [decree(7, 301), decree(8, 200), decree(9, 50)],
		dms: [dm(4, 302), dm(5, 150)],
	});
	expect(keys(items)).toEqual(["dm-4", "message-2+decree-7", "decree-8", "dm-5", "message-1", "decree-9"]);
});

test("a message linked to a decree that isn't in the list stands alone", () => {
	expect(timeline({ messages: [message(1, 10, 99)], decrees: [], dms: [] })).toEqual([
		{ kind: "message", at: 10, message: message(1, 10, 99), decree: undefined },
	]);
});

test("stretches of history join into one list, newest stretch first", () => {
	const items = timeline(joined([
		{ messages: [message(2, 300, 7)], decrees: [decree(7, 301)], dms: [] },
		{ messages: [message(1, 100)], decrees: [], dms: [dm(5, 150)] },
	]));
	expect(keys(items)).toEqual(["message-2+decree-7", "dm-5", "message-1"]);
});
