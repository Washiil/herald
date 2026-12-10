/**
 * What set off the code running now, so tasks that set each other off stop. Setup code, and a run that Discord starts,
 * begin a chain (depth 0, no origin). A run that a task event starts is one hop further along than the run that sent
 * it, with the sending task as its origin (Herald's own events have none). A timer's runs are part of the chain of the
 * code that set it: depth 0 from setup code, the handler's own from a handler, so answering through task.at doesn't
 * start afresh. A Discord event fired by running code itself (a fake ctx.client.emit, or discord.js reporting what a
 * call did) is part of that code's chain. TaskManager's guard sets each run's chain explicitly. Anything that lets one
 * task's doings start another's run carries the chain on the same way: it starts the run at `nextHop`, or drops it there.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export interface Chain {
  /** The task whose code is running now; null outside any task's code. */
  task: string | null;
  /** The task whose event set this run off; null if Discord, setup code or Herald itself did. */
  origin: string | null;
  /** How many task events lie between this run and the Discord event or setup that began the chain. */
  depth: number;
}

/** How many task events in a row tasks may set each other off with; a further one is dropped. */
export const MAX_HOPS = 3;

/** Where a chain begins: a Discord event, setup code, or code outside any task (a decree, Herald itself). */
export const START: Chain = Object.freeze({ task: null, origin: null, depth: 0 });

const chain = new AsyncLocalStorage<Chain>();

/** The chain the running code is part of: START outside any task's code. */
export function currentChain(): Chain {
  return chain.getStore() ?? START;
}

/** Runs `fn` (and everything it awaits or schedules) as the start of a chain, in no task's code: what Herald does by itself. */
export function beginChain<T>(fn: () => T): T {
  return chain.run(START, fn);
}

/** Runs `fn` (and everything it awaits or schedules) as task `task`'s code, part of `link`. */
export function inChain<T>(link: Chain, task: string, fn: () => T): T {
  return chain.run({ task, origin: link.origin, depth: link.depth }, fn);
}

/**
 * The chain a run set off by the running code continues, `origin` being what set it off (a task's id, or null for
 * Herald), or null if that run would go past MAX_HOPS and must be dropped.
 */
export function nextHop(origin: string | null): Chain | null {
  const depth = currentChain().depth + 1;
  return depth > MAX_HOPS ? null : { task: null, origin, depth };
}
