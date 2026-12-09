import { expect, test } from "bun:test";
import { onServerCode } from "./sync.ts";

test("code from the server loads quietly unless it would throw away unsaved edits", () => {
	expect(onServerCode(null, "", "v1")).toBe("load"); // first load
	expect(onServerCode("v1", "v1 edited", "v1")).toBe("same"); // a refetch with nothing new
	expect(onServerCode("v1", "v1", "v2")).toBe("load"); // changed elsewhere, nothing unsaved here
	expect(onServerCode("v1", "v2", "v2")).toBe("load"); // our own save coming back
	expect(onServerCode("v1", "v1 edited", "v2")).toBe("conflict"); // changed elsewhere while edited here
});

test("a draft kept elsewhere is compared three ways with the code it last matched", () => {
	expect(onServerCode("v1", "v1", "v2", true)).toBe("load"); // reopened untouched after the task changed: it follows
	expect(onServerCode("v1", "v1 edited", "v2", true)).toBe("conflict"); // edited meanwhile: it's behind, and asks
	expect(onServerCode("v1", "v1 edited", "v1", true)).toBe("same"); // the task hasn't moved: the edits stay
	expect(onServerCode("v1", "v2", "v2", true)).toBe("load"); // the draft was deployed: they match again
	expect(onServerCode(null, "my draft", "v1", true)).toBe("base"); // what it last matched isn't known: never loaded over
});
