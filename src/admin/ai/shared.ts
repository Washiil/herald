/** What the admin panel's AI features share: metering their spend, and turning API failures into answers. */
import Anthropic from "@anthropic-ai/sdk";
import { describeApiError } from "../../agent/index.ts";
import { type UsageCallback, type UsageLike, usageFields } from "../../ai/index.ts";
import type { Store } from "../../db/index.ts";
import { inert } from "../../util/fence.ts";
import type { AiSpend } from "../api.ts";
import { apiError } from "../registry.ts";

/** How long an AI request may sit idle before Bun drops it: Bun's maximum, as Claude can think a while and run several queries. */
export const AI_TIMEOUT_SECONDS = 255;

/** How much of a person's name a prompt quotes. */
const NAME_CHARS = 100;

/**
 * A person's name as the panel's system prompts put it in a sentence of theirs: inert, as every value Herald quotes is
 * (util/fence.ts: on one line, fence tags escaped), with invisible characters gone and runs of spaces made one, cut short,
 * and in JSON's quotes, which is what marks where it ends in the sentence ("Colden", a courtier, builds…), so nothing in
 * it can read as Herald's own words. Names are typed by people (the monarch names courtiers in the panel, with anything
 * in them).
 */
export function quotedName(name: string): string {
  const flat = inert(name.replace(/[\p{Cc}\p{Cf}]+/gu, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_CHARS);
  return JSON.stringify(flat || "someone");
}

/** Records each call's usage (source "admin") under `userId`, whoever asked, and adds up what this one request spent. */
export function meter(store: Store, userId: string): { onUsage: UsageCallback; spent(): AiSpend } {
  let cost = 0;
  let calls = 0;
  return {
    onUsage: (model: string, usage: UsageLike) => {
      const fields = usageFields(model, usage);
      store.recordUsage({ source: "admin", userId, ...fields });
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
