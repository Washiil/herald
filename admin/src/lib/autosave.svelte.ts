/** An AutosaveQueue (see autosave.ts) whose status the page can show. */
import { type AutosaveOptions, AutosaveQueue, type SaveStatus } from "./autosave.ts";

export type { SaveStatus } from "./autosave.ts";

export class Autosave<Fields extends object> {
	status = $state<SaveStatus>("idle");
	/** Why the last save failed. */
	error = $state<string | null>(null);
	private readonly queue: AutosaveQueue<Fields>;

	constructor(options: Omit<AutosaveOptions<Fields>, "onStatus">) {
		this.queue = new AutosaveQueue({
			...options,
			onStatus: (status, error) => {
				this.status = status;
				this.error = error;
			},
		});
	}

	change(fields: Partial<Fields>): void {
		this.queue.change(fields);
	}
	flush(unloading = false): Promise<void> {
		return this.queue.flush(unloading);
	}
	cancel(): void {
		this.queue.cancel();
	}
	markSaved(fields: Partial<Fields>): void {
		this.queue.markSaved(fields);
	}
}
