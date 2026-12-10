/**
 * What set off the code running now, so tasks that set each other off stop. A run that Discord starts begins a chain
 * (depth 0, no origin). A run that a task event starts is one hop further along than the run that sent it, with the
 * sending task as its origin (Herald's own events have none). A decree a task issues (ctx.decree) is a hop on from the
 * handler that issued it, and its code counts as that task's. Setup code goes on the chain it's set up in: a fresh one,
 * unless a decree a task issued sets it up. A timer's runs are part of the chain of the handler that set it, so answering
 * through task.at doesn't start afresh; one that setup code set starts afresh (depth 0). A Discord event fired by running
 * code itself (a fake ctx.client.emit, or discord.js reporting what a call did) is part of that code's chain.
 * TaskManager's guard sets each run's chain explicitly. Anything that lets one task's doings start another's run carries
 * the chain on the same way: it starts the run at `nextHop`, or drops it there. A chain that has passed through a decree a
 * task issued is marked so (`decreed`) from there on, wherever it goes, and no ctx.decree along it works: decrees can't set
 * off decrees, by any route.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { acting } from "../../court/requester.ts";
import { workScope } from "../../util/log.ts";

export interface Chain {
  /** The task whose code is running now; null outside any task's code. */
  task: string | null;
  /** The task whose event set this run off; null if Discord, setup code or Herald itself did. */
  origin: string | null;
  /** How many task events lie between this run and the Discord event or setup that began the chain. */
  depth: number;
  /**
   * Whether the chain has passed through a decree a task issued (or the doings of a task such a decree wrote): then no
   * ctx.decree along it works. Carried on by every link, as depth is.
   */
  decreed?: boolean;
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
  return chain.run({ task, origin: link.origin, depth: link.depth, decreed: link.decreed }, fn);
}

/**
 * The chain a run set off by the running code continues, `origin` being what set it off (a task's id, or null for
 * Herald), or null if that run would go past MAX_HOPS and must be dropped.
 */
export function nextHop(origin: string | null): Chain | null {
  const { depth, decreed } = currentChain();
  return depth + 1 > MAX_HOPS ? null : { task: null, origin, depth: depth + 1, decreed };
}

/** `link`, marked as having passed through a decree a task issued. */
export function decreed(link: Chain): Chain {
  return { ...link, decreed: true };
}

/**
 * Whether the event being handled was fired by running code (ctx.client.emit): it comes from inside a chain under way (a
 * task's code) or a decree's or task's work scope (a decree's code runs at a chain's start, but in its scope). Who is
 * acting isn't asked: Herald's listener guard runs a courtier's own listeners (their tasks' among them) as that courtier
 * whatever fired the event, so a listener that may be a courtier's can only ask this.
 */
export function firedByCode(): boolean {
  return currentChain() !== START || workScope.getStore() !== undefined;
}

/**
 * Whether the code running now is Discord's own: an event from the gateway, not one that running code fired. That is when
 * it wasn't fired by code (firedByCode) and no one is acting either (a courtier's own listener, run as them, firing one in
 * turn). Only such an event may give Herald a command; ask it in Herald's own listeners, registered as no one.
 */
export function fromDiscord(): boolean {
  return acting.getStore() === undefined && !firedByCode();
}

/**
 * Whether the code running now is someone's work (a decree's or a task's, or what it set off): anyone is acting, or
 * there's a work scope, or a chain is under way. What it registers to be called later keeps this context (see
 * court/listener-guard.ts and court/context-guard.ts); what Herald, discord.js or Bun register outside it is left alone.
 */
export function inWork(): boolean {
  return !fromDiscord();
}

/** Runs `fn` outside all of it: no one acting, no work scope, no chain. What it registers is Herald's own. */
export function outsideWork<T>(fn: () => T): T {
  return acting.exit(() => workScope.exit(() => chain.exit(fn)));
}
