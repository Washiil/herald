/**
 * Gathers items over a short window and hands them over once, as a set: a burst of events (a replay of
 * hundreds after reconnecting) becomes one refresh per query, not hundreds. No Svelte here, so
 * `bun test` can check it.
 */
export interface Batch<T> {
	add(items: Iterable<T>): void;
	/** Drops what's waiting, without flushing it. */
	cancel(): void;
}

export function batch<T>(windowMs: number, flush: (items: Set<T>) => void): Batch<T> {
	const waiting = new Set<T>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		add(items) {
			for (const item of items) waiting.add(item);
			if (timer || !waiting.size) return;
			timer = setTimeout(() => {
				timer = undefined;
				const items = new Set(waiting);
				waiting.clear();
				flush(items);
			}, windowMs);
		},
		cancel() {
			clearTimeout(timer);
			timer = undefined;
			waiting.clear();
		},
	};
}
