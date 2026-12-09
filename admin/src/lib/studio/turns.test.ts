import { expect, test } from "bun:test";
import { retriesAfterStop } from "./turns.ts";

test("a turn refused as 'still answering' just after a Stop is tried once more; other refusals aren't", () => {
	expect(retriesAfterStop(409, 10_000, 10_400)).toBe(true); // the stopped reply is being stored
	expect(retriesAfterStop(409, 10_000, 14_000)).toBe(false); // long after: another turn really is under way
	expect(retriesAfterStop(409, 0, 10_000)).toBe(false); // never stopped
	expect(retriesAfterStop(400, 10_000, 10_100)).toBe(false);
});
