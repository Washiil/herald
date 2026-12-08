/** What the admin panel's AI features share: metering their spend, and turning API failures into answers. */
import Anthropic from "@anthropic-ai/sdk";
import { describeApiError } from "../../agent/index.ts";
import { type UsageCallback, type UsageLike, usageFields } from "../../ai/index.ts";
import type { Store } from "../../db/index.ts";
import type { AiSpend } from "../api.ts";
import { apiError } from "../registry.ts";

/** How long an AI request may sit idle before Bun drops it: Bun's maximum, as Claude can think a while and run several queries. */
export const AI_TIMEOUT_SECONDS = 255;

/** Records each call's usage (source "admin") and adds up what this one request spent. */
export function meter(store: Store): { onUsage: UsageCallback; spent(): AiSpend } {
  let cost = 0;
  let calls = 0;
  return {
    onUsage: (model: string, usage: UsageLike) => {
      const fields = usageFields(model, usage);
      store.recordUsage({ source: "admin", ...fields });
      cost += fields.costUsd;
      calls++;
    },
    spent: () => ({ cost, calls }),
  };
}

/** Claude answered, but not in a form the feature can use. */
export class UnusableReplyError extends Error {}

/** Runs an AI feature; a Claude API failure or an unusable reply becomes a 502 saying what went wrong (anything else still throws). */
export async function answering<T>(work: () => Promise<T>): Promise<T | Response> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof Anthropic.APIError) return apiError(describeApiError(err), 502);
    if (err instanceof UnusableReplyError) return apiError(err.message, 502);
    throw err;
  }
}
