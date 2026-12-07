import type { Store, UsageInput } from "../db/index.ts";
import { type UsageLike, usageFields } from "./pricing.ts";

/** What a Claude call's spend is charged to in the usage table. */
export interface Attribution {
  commandId?: number | null;
  taskId?: string | null;
}

/** Called with the model and token usage of every Claude response. */
export type UsageCallback = (model: string, usage: UsageLike) => void;

/** A UsageCallback that records each response's tokens and estimated cost in the usage table. */
export function usageRecorder(store: Store, source: UsageInput["source"], attribution: Attribution = {}): UsageCallback {
  return (model, usage) => store.recordUsage({ source, ...attribution, ...usageFields(model, usage) });
}
