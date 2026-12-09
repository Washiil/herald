import { log } from "../util/log.ts";

/** USD per million tokens. Cache writes use the 5-minute rate (1.25x input). */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const price = (input: number, output: number, cacheRead = input / 10): Price => ({ input, output, cacheRead, cacheWrite: input * 1.25 });

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": price(4, 20, 0.2),
  "claude-opus-5": price(5, 25),
  "claude-opus-4-8": price(5, 25),
  "claude-opus-4-7": price(5, 25),
  "claude-sonnet-5-5": price(2, 10, 0.1),
  "claude-sonnet-5": price(2, 10),
  "claude-haiku-5-5": price(0.1, 0.5),
  "claude-fable-5-2": price(8, 40, 0.2),
};

/** The models the admin panel offers to switch to, most capable first. Each needs a price above. */
export const MODELS = [
  { id: "claude-fable-5-2", label: "Fable 5.2", note: "Most capable, slowest and dearest" },
  { id: "claude-opus-5-5", label: "Opus 5.5", note: "Strong all-rounder" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", note: "Fast and capable" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "Fastest and cheapest; for simple decrees" },
] as const;

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

const FALLBACK_MODEL = "claude-opus-5-5";
/** Models already warned about, so an unknown model is logged once rather than on every call. */
const warned = new Set<string>();

/** The price of `model` (or of the model it's a dated version of), or null if it isn't in the table. */
export function knownPrice(model: string): Price | null {
  return PRICES[model] ?? PRICES[Object.keys(PRICES).find((k) => model.startsWith(k)) ?? ""] ?? null;
}

/** The price of `model` (or of the model it's a dated version of); unknown models are priced as FALLBACK_MODEL. */
export function priceFor(model: string): Price {
  const known = knownPrice(model);
  if (known) return known;
  if (!warned.has(model)) {
    warned.add(model);
    log.warn(`No price known for ${model}; estimating its cost at ${FALLBACK_MODEL} prices. Add it to PRICES in src/ai/pricing.ts.`);
  }
  return PRICES[FALLBACK_MODEL]!;
}

/** Estimated cost in USD of one API response. */
export function costOf(model: string, u: UsageLike): number {
  const p = priceFor(model);
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  );
}

export function formatUsd(usd: number): string {
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/** Converts an API usage block into the fields the usage table stores. */
export function usageFields(model: string, u: UsageLike) {
  return {
    model,
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    costUsd: costOf(model, u),
  };
}
