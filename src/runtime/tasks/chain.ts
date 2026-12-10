/**
 * Hops along a chain (court/work.ts), so tasks that set each other off stop. A run Discord starts begins a chain, and so
 * does setup code, unless a decree a task issued sets it up. Each run a task's doings set off (its events, a decree it
 * issues, whose code counts as that task's) is a hop further: whatever lets that happen starts the run at nextHop, or
 * drops it there. A timer's runs stay on the chain of the handler that set it (one setup code set starts afresh), and a
 * Discord event running code fires is part of that code's chain. Decrees can't set off decrees, by any route (decreed).
 */
import { type Chain, currentChain } from "../../court/index.ts";

/** How many task events in a row tasks may set each other off with; a further one is dropped. */
export const MAX_HOPS = 3;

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
