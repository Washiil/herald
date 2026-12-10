import type { Store, UsageInput } from "../db/index.ts";
import { bus } from "../util/events.ts";
import { type UsageLike, usageFields } from "./pricing.ts";

/** What a Claude call's spend is charged to in the usage table. */
export interface Attribution {
  commandId?: number | null;
  taskId?: string | null;
  /** Who asked, for the admin panel's AI features. */
  userId?: string | null;
}

/** Called with the model and token usage of every Claude response. */
export type UsageCallback = (model: string, usage: UsageLike) => void;

/**
 * A UsageCallback that records each response's tokens and estimated cost in the usage table, announces it on the event
 * bus, and returns what it recorded.
 */
export function usageRecorder(
  store: Store,
  source: UsageInput["source"],
  attribution: Attribution = {},
): (model: string, usage: UsageLike) => UsageInput {
  return (model, usage) => {
    const recorded = { source, ...attribution, ...usageFields(model, usage) };
    store.recordUsage(recorded);
    bus.emit("usage", recorded);
    return recorded;
  };
}
