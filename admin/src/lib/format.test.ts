import { expect, test } from "bun:test";
import { greeting, modelName, usd } from "./format.ts";

test("model ids read as people say them", () => {
	expect(modelName("claude-opus-5-5")).toBe("Opus 5.5");
	expect(modelName("claude-fable-5-2")).toBe("Fable 5.2");
	expect(modelName("claude-opus-5")).toBe("Opus 5");
	expect(modelName("my-own-model")).toBe("my-own-model");
});

test("greetings follow the time of day", () => {
	expect(greeting(new Date(2026, 0, 1, 9))).toBe("Good morning");
	expect(greeting(new Date(2026, 0, 1, 13))).toBe("Good afternoon");
	expect(greeting(new Date(2026, 0, 1, 21))).toBe("Good evening");
});

test("tiny amounts keep two significant digits", () => {
	expect(usd(0.00261)).toBe("$0.0026");
	expect(usd(1.666)).toBe("$1.67");
	expect(usd(0)).toBe("$0.00");
});
