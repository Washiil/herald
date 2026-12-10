import { expect, test } from "bun:test";
import { namedSession } from "./visit.ts";

test("a /studio URL names a session by its number, none for a new task, and nothing real otherwise", () => {
	expect(namedSession(undefined)).toBeNull();
	expect(namedSession("12")).toBe(12);
	expect(namedSession("12abc")).toBeNaN();
	expect(namedSession("-1")).toBeNaN();
});
