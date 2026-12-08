import { expect, test } from "bun:test";
import type { DecreeSummary, InboundRow, OutboundDmRow } from "$api";
import { itemKey, timeline } from "./timeline.ts";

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

test("when a list came cut short, the merge stops where every cut list still reaches", () => {
	// Two a page (the limit here): the messages reach back to t=200; the decrees, also cut, to t=50.
	const items = timeline({ messages: [message(1, 300), message(2, 200, 9)], decrees: [decree(8, 250), decree(9, 201), decree(7, 50)], dms: [] }, 2);
	expect(items.map((i) => i.at)).toEqual([300, 250, 200]); // the decree at 50 might have a message older than any shown
	// Neither cut: everything.
	expect(timeline({ messages: [message(1, 300)], decrees: [decree(7, 50)], dms: [] }, 2).map((i) => i.at)).toEqual([300, 50]);
	// Only the DMs cut, reaching back to t=250: older messages might have had replies that aren't shown.
	const dms = timeline({ messages: [message(1, 300), message(2, 100)], decrees: [], dms: [dm(1, 400), dm(2, 250)] }, 2);
	expect(dms.map((i) => i.at)).toEqual([400, 300, 250]);
});
