import { expect, spyOn, test } from "bun:test";
import { costOf, formatUsd, knownPrice, MODELS, priceFor } from "./pricing.ts";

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

test("an unknown model is priced as Opus 5.5, with one warning", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  expect(priceFor("claude-mystery-9")).toEqual(priceFor("claude-opus-5-5"));
  expect(priceFor("claude-mystery-9")).toEqual(priceFor("claude-opus-5-5"));
  expect(warn).toHaveBeenCalledTimes(1);
  expect(String(warn.mock.calls[0]![0])).toContain("claude-mystery-9");
  warn.mockRestore();
});

test("every model the panel offers has a price of its own", () => {
  for (const { id } of MODELS) expect(knownPrice(id)).not.toBeNull();
  expect(knownPrice("claude-mystery")).toBeNull();
});
