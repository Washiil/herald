import { expect, test } from "bun:test";
import { takeLines } from "./ndjson.ts";

test("whole lines come out as they arrive; a line split across chunks waits for its end", () => {
	let rest = "";
	const seen: string[] = [];
	for (const chunk of ['{"a":1}\n{"b"', ':2}\n', "", '{"c":3}\n\n{"d"']) {
		const taken = takeLines(rest, chunk);
		seen.push(...taken.lines);
		rest = taken.rest;
	}
	expect(seen).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
	expect(rest).toBe('{"d"');
});
