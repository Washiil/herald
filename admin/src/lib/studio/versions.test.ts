import { expect, test } from "bun:test";
import { appliesAtOnce, lineChanges, sentWith, versionAction, versionNumbers } from "./versions.ts";

const user = (id: number, code: string) => ({ id, role: "user" as const, code });
const reply = (id: number, code: string | null) => ({ id, role: "assistant" as const, code });

test("every reply with code is a version, numbered in order; answers without code and the monarch's messages aren't", () => {
	const messages = [user(1, "a"), reply(2, "b"), user(3, "b"), reply(4, null), user(5, "b2"), reply(6, "c")];
	expect([...versionNumbers(messages)]).toEqual([
		[2, 1],
		[6, 2],
	]);
	expect(sentWith(messages, 6)).toBe("b2"); // a diff is against the code that turn was sent with, hand edits included
	expect(sentWith(messages, 2)).toBe("a");
	expect(sentWith([reply(9, "x")], 9)).toBeNull();
});

test("a reply applies at once only if the editor didn't change while Claude wrote", () => {
	expect(appliesAtOnce("sent", "sent")).toBe(true);
	expect(appliesAtOnce("sent", "sent, then edited")).toBe(false);
});

test("a version is the editor's, waits to be applied, or can be loaded back", () => {
	expect(versionAction("v2", "v2", false)).toBe("current");
	expect(versionAction("v2", "v2", true)).toBe("current"); // applied by hand since
	expect(versionAction("v2", "edited", true)).toBe("apply");
	expect(versionAction("v1", "v2", false)).toBe("load");
});

test("a version's changes are counted in lines added and taken away", () => {
	expect(lineChanges("a\nb\nc", "a\nb\nc")).toEqual({ added: 0, removed: 0 });
	expect(lineChanges("a\nb\nc", "a\nB\nc\nd")).toEqual({ added: 2, removed: 1 }); // b changed to B, d added
	expect(lineChanges("", "x\ny")).toEqual({ added: 2, removed: 0 });
	expect(lineChanges("x\ny", "")).toEqual({ added: 0, removed: 2 });
});
