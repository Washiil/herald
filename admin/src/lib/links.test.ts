import { expect, test } from "bun:test";
import { isExternal, safeHref } from "./links.ts";

test("web, email and panel links pass", () => {
	expect(safeHref("https://discord.com/channels/1")).toBe("https://discord.com/channels/1");
	expect(safeHref("HTTP://example.com")).toBe("HTTP://example.com");
	expect(safeHref("mailto:queen@example.com")).toBe("mailto:queen@example.com");
	expect(safeHref("/tasks/tabcd")).toBe("/tasks/tabcd");
	expect(safeHref("#section")).toBe("#section");
	expect(isExternal("https://x.dev")).toBe(true);
	expect(isExternal("/decrees/3")).toBe(false);
});

test("script and data links don't, however they're dressed up", () => {
	for (const url of [
		"javascript:alert(1)",
		"JavaScript:alert(1)",
		"JAVASCRIPT:alert(1)",
		" javascript:alert(1)",
		"java\tscript:alert(1)",
		"java\nscript:alert(1)",
		"\u0000javascript:alert(1)",
		"jav\u0001ascript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"DATA:text/html;base64,PHNjcmlwdD4=",
		"vbscript:msgbox(1)",
		"VBScript:msgbox(1)",
		"//evil.example/steal",
		"\\\\evil.example",
		"",
		undefined,
		42,
	]) {
		expect([url, safeHref(url)]).toEqual([url, null]);
	}
});
