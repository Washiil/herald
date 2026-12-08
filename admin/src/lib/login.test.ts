import { expect, test } from "bun:test";
import { discordLoginPath, LOGIN_ERRORS, loginErrorMessage, nextPage } from "./login.ts";

test("each way a Discord sign-in can end reads as its own message, and anything else as a general one", () => {
	for (const [code, message] of Object.entries(LOGIN_ERRORS)) expect([code, loginErrorMessage(code)]).toEqual([code, message]);
	expect(loginErrorMessage("not-in-court")).toBe("Your Discord account isn't in Herald's court. Ask the monarch to add you.");
	expect(new Set(Object.values(LOGIN_ERRORS)).size).toBe(Object.keys(LOGIN_ERRORS).length); // none repeats another
	expect(loginErrorMessage("something-new")).toBe("Signing in didn't work. Try again.");
	expect(loginErrorMessage("toString")).toBe("Signing in didn't work. Try again."); // not a code just because objects have it
	expect(loginErrorMessage(null)).toBeNull();
	expect(loginErrorMessage("")).toBeNull();
});

const ORIGIN = "https://herald.example.ts.net";

test("after signing in, only a page of the panel is gone to", () => {
	for (const ok of ["/", "/tasks", "/tasks/t1?tab=state#top", "/users/123456789012345678"]) expect([ok, nextPage(ok, ORIGIN)]).toEqual([ok, ok]);
	expect(nextPage(null, ORIGIN)).toBe("/");
	expect(nextPage(`${ORIGIN}/decrees/4`, ORIGIN)).toBe("/decrees/4"); // its own address is a page of the panel too
	for (const unsafe of [
		"//evil.example",
		"/\\evil.example",
		"https://evil.example/",
		"javascript:alert(1)",
		"/\t/evil.example",
		"/.//evil.example", // resolves to //evil.example, which a browser takes for another site
		"/a/..//evil.example",
		"http://[::1", // not even a URL
	]) {
		expect([unsafe, nextPage(unsafe, ORIGIN)]).toEqual([unsafe, "/"]);
	}
});

test("the Discord link carries the page to come back to", () => {
	expect(discordLoginPath("/")).toBe("/api/auth/discord?next=%2F");
	expect(discordLoginPath("/tasks/t1?tab=state#top")).toBe("/api/auth/discord?next=%2Ftasks%2Ft1%3Ftab%3Dstate%23top");
	expect(new URL(discordLoginPath("/a&b=c"), ORIGIN).searchParams.get("next")).toBe("/a&b=c"); // nothing leaks into other parameters
});
