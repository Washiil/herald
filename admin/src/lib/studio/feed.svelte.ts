/** A task's feed for the Studio's Run pane (see run.ts), kept up to date from the live event stream while it's attached. */
import { batch } from "../batch.ts";
import { live } from "../live.svelte.ts";
import { addToFeed, type Feed, type FeedError, type FeedLog, type FeedRun, feedFrom } from "./run.ts";

export class TaskFeed implements Feed {
	runs = $state<FeedRun[]>([]);
	errors = $state<FeedError[]>([]);
	logs = $state<FeedLog[]>([]);

	/** Starts from what the stream has already brought, in the order it came. */
	constructor(readonly taskId: string) {
		const seen = feedFrom([...live.activity, ...live.logs].sort((a, b) => a.seq - b.seq), taskId);
		this.runs = seen.runs;
		this.errors = seen.errors;
		this.logs = seen.logs;
	}

	/** Follows the stream; the function it returns stops that. */
	attach(refresh: () => void): () => void {
		// A run may change task.state. Refresh the linked task once per burst, even for a busy listener.
		const runs = batch<string>(2000, refresh);
		const detach = live.listen((event) => {
			addToFeed(this, event, this.taskId);
			if (event.type === "task.run" && event.data.id === this.taskId) runs.add([this.taskId]);
		});
		return () => {
			detach();
			runs.cancel();
		};
	}
}
