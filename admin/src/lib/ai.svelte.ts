/**
 * One AI request at a time from a panel (ask, copilot, triage): pending with the seconds it has taken,
 * cancellable, then a result or an error. Claude can think for minutes, so it's a plain fetch the reader
 * can abort, not a cached query.
 */
import { api, ApiError } from "./api.ts";

export class AiRequest<Body, Result> {
	pending = $state(false);
	seconds = $state(0);
	result = $state<Result>();
	error = $state<string>();

	private controller: AbortController | undefined;
	private timer: ReturnType<typeof setInterval> | undefined;

	constructor(private readonly path: string) {}

	async run(body: Body): Promise<Result | undefined> {
		this.cancel();
		const controller = new AbortController();
		this.controller = controller;
		this.pending = true;
		this.seconds = 0;
		this.error = undefined;
		this.result = undefined;
		this.timer = setInterval(() => this.seconds++, 1000);
		try {
			this.result = await api.send<Result>("POST", this.path, body, { signal: controller.signal });
			return this.result;
		} catch (err) {
			if (controller.signal.aborted) return undefined; // cancelled: nothing to report
			this.error = err instanceof ApiError ? err.message : "Herald didn't answer.";
			return undefined;
		} finally {
			if (this.controller === controller) this.settle();
		}
	}

	/** Stops waiting (the request is aborted), leaving no result or error. */
	cancel(): void {
		this.controller?.abort();
		this.settle();
	}

	private settle(): void {
		clearInterval(this.timer);
		this.timer = undefined;
		this.controller = undefined;
		this.pending = false;
	}
}
