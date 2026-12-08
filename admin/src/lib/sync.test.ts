import { expect, test } from "bun:test";
import { onServerCode } from "./sync.ts";

test("code from the server loads quietly unless it would throw away unsaved edits", () => {
	expect(onServerCode(null, "", "v1")).toBe("load"); // first load
	expect(onServerCode("v1", "v1 edited", "v1")).toBe("same"); // a refetch with nothing new
	expect(onServerCode("v1", "v1", "v2")).toBe("load"); // changed elsewhere, nothing unsaved here
	expect(onServerCode("v1", "v2", "v2")).toBe("load"); // our own save coming back
	expect(onServerCode("v1", "v1 edited", "v2")).toBe("conflict"); // changed elsewhere while edited here
});
