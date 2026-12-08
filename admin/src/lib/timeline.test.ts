import { expect, test } from "bun:test";
import type { DecreeSummary, InboundRow } from "$api";
import { timeline } from "./timeline.ts";

const message = (id: number, at: number, commandId: number | null = null) => ({ id, at, command_id: commandId, text: `m${id}` }) as InboundRow;
const decree = (id: number, at: number) => ({ id, at, text: `d${id}` }) as DecreeSummary;

test("messages and decrees merge newest first, and a decree given by a listed message is shown with it, once", () => {
	const items = timeline([message(1, 100), message(2, 300, 7)], [decree(7, 301), decree(8, 200), decree(9, 50)]);
	expect(items.map((i) => (i.kind === "message" ? `m${i.message.id}${i.decree ? `+d${i.decree.id}` : ""}` : `d${i.decree.id}`))).toEqual([
		"m2+d7",
		"d8",
		"m1",
		"d9",
	]);
});

test("a message linked to a decree that isn't in the list stands alone", () => {
	expect(timeline([message(1, 10, 99)], [])).toEqual([{ kind: "message", at: 10, message: message(1, 10, 99), decree: undefined }]);
});

test("when a list came cut short, the merge stops where both lists still reach", () => {
	// Two messages a page (the limit here) reach back to t=200; the decrees reach back to t=50.
	const items = timeline([message(1, 300), message(2, 200, 9)], [decree(8, 250), decree(9, 201), decree(7, 50)], 2);
	expect(items.map((i) => i.at)).toEqual([300, 250, 200]); // the decree at 50 might have a message older than any shown
	expect(timeline([message(1, 300)], [decree(7, 50)], 2).map((i) => i.at)).toEqual([300, 50]); // neither full: everything
});
