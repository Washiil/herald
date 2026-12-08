import { expect, test } from "bun:test";
import { initials, isMonarch } from "./people.ts";

test("only the monarch is the monarch: a courtier, or nobody known, isn't", () => {
	expect(isMonarch({ role: "monarch" })).toBe(true);
	expect(isMonarch({ role: "courtier" })).toBe(false);
	expect(isMonarch(null)).toBe(false);
	expect(isMonarch(undefined)).toBe(false);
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
