/**
 * Saving something as it's edited: changes are gathered while typing goes on and saved together once it pauses, one
 * save at a time, in order. A failed save keeps its changes for the next try. Pure (it reports through `onStatus`), so
 * `bun test` can check it; autosave.svelte.ts makes its status reactive.
 */

/** idle: nothing to save yet; waiting: changes wait for typing to pause; then saving, saved or failed. */
export type SaveStatus = "idle" | "waiting" | "saving" | "saved" | "failed";

/** How a save is made: `unloading` when the page is going away, so it should try to outlive it. */
export type Save<Fields> = (changes: Partial<Fields>, how: { unloading: boolean }) => Promise<void>;

export interface AutosaveOptions<Fields> {
	save: Save<Fields>;
	/** The fields' values as they are where they're saved, so only real changes are sent. */
	saved?: Partial<Fields>;
	onStatus?: (status: SaveStatus, error: string | null) => void;
	/** How long typing must pause before what changed is saved, in ms. */
	delay?: number;
}

export class AutosaveQueue<Fields extends object> {
	/** The latest value of each field, saved or about to be. */
	private readonly known: Partial<Fields>;
	private pending: Partial<Fields> = {};
	private timer: ReturnType<typeof setTimeout> | undefined;
	private queue: Promise<void> = Promise.resolve();
	private readonly save: Save<Fields>;
	private readonly onStatus: (status: SaveStatus, error: string | null) => void;
	private readonly delay: number;

	constructor({ save, saved = {}, onStatus = () => {}, delay = 800 }: AutosaveOptions<Fields>) {
		this.save = save;
		this.known = { ...saved };
		this.onStatus = onStatus;
		this.delay = delay;
	}

	/** Notes new values; those that differ from what's known are saved once typing pauses. */
	change(fields: Partial<Fields>): void {
		const changed = (Object.keys(fields) as (keyof Fields)[]).filter((key) => fields[key] !== this.known[key]);
		if (!changed.length) return;
		for (const key of changed) this.pending[key] = this.known[key] = fields[key];
		this.onStatus("waiting", null);
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), this.delay);
	}

	/** Saves what's waiting now, after any save under way. */
	flush(unloading = false): Promise<void> {
		clearTimeout(this.timer);
		this.queue = this.queue.then(() => this.saveWaiting(unloading));
		return this.queue;
	}

	/** Notes values that are already saved (saved elsewhere, say by Herald itself): they aren't sent again. */
	markSaved(fields: Partial<Fields>): void {
		for (const key of Object.keys(fields) as (keyof Fields)[]) {
			this.known[key] = fields[key];
			if (this.pending[key] === fields[key]) delete this.pending[key];
		}
	}

	/** Forgets what's waiting (what it would be saved to is going away). */
	cancel(): void {
		clearTimeout(this.timer);
		this.pending = {};
		this.onStatus("idle", null);
	}

	private async saveWaiting(unloading: boolean): Promise<void> {
		const changes = this.pending;
		if (!Object.keys(changes).length) return;
		this.pending = {};
		this.onStatus("saving", null);
		try {
			await this.save(changes, { unloading });
			if (!Object.keys(this.pending).length) this.onStatus("saved", null);
		} catch (err) {
			this.pending = { ...changes, ...this.pending }; // tried again with the next change, or by hand
			this.onStatus("failed", err instanceof Error ? err.message : String(err));
		}
	}
}
