import { createSubscriber } from "svelte/reactivity";

/** How often the time moves on for what reads it: "in 3 minutes" and "2 minutes ago" are good to the half minute. */
const TICK_MS = 30_000;

/** The time, for relative times that stay true while a page stays open. It only ticks while something on the page reads it. */
class Time {
	readonly #subscribe = createSubscriber((update) => {
		const timer = setInterval(update, TICK_MS);
		return () => clearInterval(timer);
	});

	get now(): number {
		this.#subscribe();
		return Date.now();
	}
}

export const time = new Time();
