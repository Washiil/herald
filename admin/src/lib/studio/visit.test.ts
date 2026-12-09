import { expect, test } from "bun:test";
import { keepsVisit, namedSession, newKind } from "./visit.ts";

test("a /studio URL names a session by its number, none for a new task, and nothing real otherwise", () => {
	expect(namedSession(undefined)).toBeNull();
	expect(namedSession("12")).toBe(12);
	expect(namedSession("12abc")).toBeNaN();
	expect(namedSession("-1")).toBeNaN();
});

test("a visit goes on only while the URL names the session it shows", () => {
	expect(keepsVisit(null, null)).toBe(true); // "New task" while already on a new task's, nothing typed
	expect(keepsVisit(20, 20)).toBe(true); // the URL catching up with the session this visit just started
	expect(keepsVisit(20, null)).toBe(false); // "New task" from a session
	expect(keepsVisit(null, 7)).toBe(false); // opening a saved session
	expect(keepsVisit(7, 5)).toBe(false); // switching sessions
	expect(keepsVisit(Number.NaN, Number.NaN)).toBe(false);
});

test("a new visit builds what the URL asks for, and asking for the other kind starts afresh until something's typed", () => {
	expect([newKind(null), newKind("order"), newKind("ORDER"), newKind("task")]).toEqual(["task", "order", "task", "task"]);
	expect(keepsVisit(null, null, "task", "order")).toBe(false); // "New order" on a new task's
	expect(keepsVisit(null, null, "order", "order")).toBe(true);
	expect(keepsVisit(20, 20, "order", "task")).toBe(true); // its session started: the URL no longer says, and needn't
});
