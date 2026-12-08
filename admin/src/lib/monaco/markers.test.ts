import { expect, test } from "bun:test";
import { problemMarkers } from "./markers.ts";

const code = ["const a = 1;", "  return process.env;"];

test("a problem with a column marks that spot; one without marks its line, or the first", () => {
	expect(problemMarkers([{ kind: "blocked", message: "no process", line: 2, column: 10 }], code)).toEqual([
		{ severity: 8, message: "no process", source: "Herald (blocked)", startLineNumber: 2, startColumn: 10, endLineNumber: 2, endColumn: 11 },
	]);
	expect(problemMarkers([{ kind: "syntax", message: "ends too soon", line: 2 }], code)[0]).toMatchObject({ startColumn: 1, endColumn: 22 });
	expect(problemMarkers([{ kind: "syntax", message: "?" }], code)[0]).toMatchObject({ startLineNumber: 1, endColumn: 13 });
});

test("lines past the end are pulled back onto the code", () => {
	expect(problemMarkers([{ kind: "syntax", message: "x", line: 9 }], code)[0]).toMatchObject({ startLineNumber: 2 });
	expect(problemMarkers([{ kind: "syntax", message: "x", line: 1 }], [])[0]).toMatchObject({ startLineNumber: 1, endColumn: 1 });
});
