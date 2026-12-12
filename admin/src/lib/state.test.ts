import { expect, test } from "bun:test";
import { sameJson, stateChanges, statePatch } from "./state.ts";

test("only the keys the reader changed are sent, compared deeply", () => {
	const loaded = { left: 5, seen: ["a", "b"], opts: { loud: true, by: "z" } };
	expect(stateChanges(loaded, { left: 5, seen: ["a", "b"], opts: { by: "z", loud: true } })).toEqual({});
	expect(stateChanges(loaded, { left: 3, seen: ["a", "b"], opts: { loud: true, by: "z" } })).toEqual({ left: 3 });
	expect(stateChanges(loaded, { ...loaded, opts: { loud: false, by: "z" }, extra: null })).toEqual({ opts: { loud: false, by: "z" }, extra: null });
	expect(stateChanges(loaded, { left: 5 })).toEqual({}); // deleting keys can't be sent
});

test("JSON sameness ignores key order but not types or array order", () => {
	expect(sameJson({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
	expect(sameJson([1, 2], [2, 1])).toBe(false);
	expect(sameJson({ a: 1 }, { a: "1" })).toBe(false);
	expect(sameJson([], {})).toBe(false);
	expect(sameJson(null, {})).toBe(false);
});

test("the state editor rejects malformed, non-object, unchanged and deleted keys before saving", () => {
	const loaded = { runs: 3, alert: false };
	for (const draft of ["{", "null", "[]", "42", '{"alert":false,"runs":3}', '{"alert":true}']) {
		expect(statePatch(loaded, draft)).toHaveProperty("error");
	}
	expect(statePatch(loaded, '{"runs":3,"alert":true,"note":null}')).toEqual({ state: { alert: true, note: null } });
});
