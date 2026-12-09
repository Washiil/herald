/**
 * Starting a Studio session's task or saving its order, or changing the one it made, and how that last went (see
 * deploy.ts). A start is one step on Herald (POST /api/studio/sessions/:id/start): the task is made as a decree would make
 * it, and the session linked to it, or a failed one dropped. A change goes through PUT /api/tasks/:id: new code swaps in
 * place (rolled back if the new setup fails); a new name alone only renames it. An order is saved, and the session linked
 * to it, in one step too (POST /api/studio/sessions/:id/order), new or changed.
 */
import type {
	StudioOrderRequest,
	StudioOrderResponse,
	StudioSessionHead,
	StudioStartRequest,
	StudioStartResponse,
	TaskEditRequest,
	TaskEditResponse,
} from "$api";
import { api, ApiError } from "../api.ts";
import { type DeployAction, type DeployOutcome, orderOutcome, refusedOutcome, startOutcome, updateOutcome } from "./deploy.ts";

/** What the deployer needs from the Studio around it. */
export interface DeployHooks {
	/** The session's id, once what's waiting is saved (a new task's session is started first). */
	session: () => Promise<number>;
	code: () => string;
	/** Whether the draft differs from the code the task runs. */
	codeChanged: () => boolean;
	/** What the task or order is called: its description. */
	description: () => string;
	/** The word the order is cast by. */
	orderName: () => string;
	guildId: () => string | null;
	taskId: () => string | null;
	/** A task was started from `sent` (its code and description), and the session linked to it as `session` says. */
	started: (session: StudioSessionHead, sent: { code: string; description: string }) => void;
	/** The task runs `code` now. */
	updated: (code: string) => void;
	/** The order was saved (new or changed), and the session linked to it, as `r` says. */
	orderSaved: (r: StudioOrderResponse) => void;
	/** Herald refused the code (its problems come with the error). */
	refused: (err: Error) => void;
}

export class Deployer {
	deploying = $state(false);
	outcome = $state<DeployOutcome | null>(null);

	/** What each action does. */
	private readonly work: Record<DeployAction, () => Promise<DeployOutcome | null>> = {
		start: () => this.start(),
		again: () => this.start(),
		update: () => this.change(),
		rename: () => this.change(),
		save: () => this.saveOrder(),
		resave: () => this.saveOrder(),
	};

	constructor(private readonly hooks: DeployHooks) {}

	/** Does `action`, keeping how it went. */
	async run(action: DeployAction): Promise<void> {
		if (this.deploying) return;
		this.deploying = true;
		this.outcome = null;
		try {
			this.outcome = await this.work[action]();
		} catch (err) {
			if (err instanceof ApiError) this.hooks.refused(err);
			this.outcome = refusedOutcome(action, err instanceof Error ? err.message : String(err));
		} finally {
			this.deploying = false;
		}
	}

	dismiss(): void {
		this.outcome = null;
	}

	private async start(): Promise<DeployOutcome> {
		const id = await this.hooks.session();
		const code = this.hooks.code();
		const description = this.hooks.description();
		const body: StudioStartRequest = { code, description, guildId: this.hooks.guildId() ?? undefined };
		const r = await api.send<StudioStartResponse>("POST", `/api/studio/sessions/${id}/start`, body);
		if (r.id !== null) this.hooks.started(r.session, { code, description });
		return startOutcome(r);
	}

	private async saveOrder(): Promise<DeployOutcome> {
		const id = await this.hooks.session();
		const body: StudioOrderRequest = { name: this.hooks.orderName(), description: this.hooks.description(), code: this.hooks.code() };
		const r = await api.send<StudioOrderResponse>("POST", `/api/studio/sessions/${id}/order`, body);
		this.hooks.orderSaved(r);
		return orderOutcome(r);
	}

	/** New code (and the name) goes live; a new name alone only renames, so nothing runs again. */
	private async change(): Promise<DeployOutcome | null> {
		const id = this.hooks.taskId();
		if (id === null) return null;
		await this.hooks.session();
		const code = this.hooks.code();
		const changed = this.hooks.codeChanged();
		const body: TaskEditRequest = { ...(changed && { code }), description: this.hooks.description() };
		const r = await api.send<TaskEditResponse>("PUT", `/api/tasks/${id}`, body);
		if (changed && !r.rolledBack) this.hooks.updated(code);
		return updateOutcome(r);
	}
}
