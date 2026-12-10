import { expect, test } from "bun:test";
import { initials, isMonarch, mayChange } from "./people.ts";

test("only the monarch is the monarch: a courtier, or nobody known, isn't", () => {
	expect(isMonarch({ role: "monarch" })).toBe(true);
	expect(isMonarch({ role: "courtier" })).toBe(false);
	expect(isMonarch(null)).toBe(false);
	expect(isMonarch(undefined)).toBe(false);
});

test("the monarch may change any task, a courtier only their own, and nobody known none", () => {
	const monarch = { id: "1", role: "monarch" as const };
	const colden = { id: "2", role: "courtier" as const };
	for (const owner_id of [null, "2", "3"]) expect([owner_id, mayChange(monarch, { owner_id })]).toEqual([owner_id, true]);
	expect([mayChange(colden, { owner_id: "2" }), mayChange(colden, { owner_id: "3" }), mayChange(colden, { owner_id: null })]).toEqual([true, false, false]);
	expect([mayChange(null, { owner_id: null }), mayChange(undefined, { owner_id: "2" })]).toEqual([false, false]);
});

test("initials are the first letters of the first and last words, whatever the name's punctuation", () => {
	expect(initials("The Queen")).toBe("TQ");
	expect(initials("colden_")).toBe("C");
	expect(initials("Zed the Bold")).toBe("ZB");
	expect(initials("  mixed   spacing  ")).toBe("MS");
	expect(initials("O'Brien")).toBe("OB");
	expect(initials("日本語")).toBe("日");
	expect(initials("𝔘nicode")).toBe("𝔘"); // a letter outside the BMP is one letter, not half of one
	expect(initials("")).toBe("?");
	expect(initials("👑 !!")).toBe("?");
});
