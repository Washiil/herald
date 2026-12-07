import { expect, test } from "bun:test";
import { costOf, formatUsd } from "./pricing.ts";

test("prices input, output and cache tokens per model", () => {
  // Opus 5.5: $4 in, $20 out, $0.20 cache read, $5 cache write per million tokens.
  expect(costOf("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4);
  expect(costOf("claude-opus-5-5", { input_tokens: 0, output_tokens: 1_000_000 })).toBeCloseTo(20);
  expect(
    costOf("claude-opus-5-5", {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 1_000_000,
      cache_creation_input_tokens: 1_000_000,
    }),
  ).toBeCloseTo(5.2);
  expect(costOf("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBeCloseTo(0.6);
  // Unknown models fall back to Opus 5.5 pricing.
  expect(costOf("claude-mystery", { input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4);
});

test("formats small and large amounts", () => {
  expect(formatUsd(0)).toBe("$0");
  expect(formatUsd(0.0042)).toBe("$0.0042");
  expect(formatUsd(1.234)).toBe("$1.23");
});
