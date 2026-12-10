/** Persistent tasks: setup scripts that register listeners and timers, restored on every boot. */
export { type Chain, currentChain, fromDiscord, MAX_HOPS } from "./chain.ts";
export { fromOtherGuild, guildsInEvent, involvesBot } from "./events.ts";
export { isFailing, TaskManager } from "./manager.ts";
export type { TaskPulse } from "./pulse.ts";
export type { TaskApi, TaskChange, TaskHandle, TaskManagerDeps, TaskSummary, TaskUpdate } from "./types.ts";
