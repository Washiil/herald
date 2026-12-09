/**
 * The Studio's chat with Claude about one task: its messages, what's being written in the composer, and the turn under
 * way, streamed as Claude writes it. Kept by the Studio, above its panes, so it outlives them (a phone turning, the
 * window crossing into tabs) and a reply keeps streaming whichever pane shows it.
 */
import type { StudioMessage, StudioTurnEvent } from "$api";
import { ApiError, api } from "../api.ts";
import { RETRY_MS, retriesAfterStop } from "./turns.ts";
import { appliesAtOnce } from "./versions.ts";

/** What the chat needs from the Studio around it. */
export interface ChatHooks {
	/** The session's id, once anything it's waiting to save is saved; a new task's session is started first. */
	session: () => Promise<number>;
	/** The code in the editor now, and putting code there. */
	code: () => string;
	load: (code: string) => void;
	/** A name Claude suggests for the task. */
	named: (title: string) => void;
}

/** The turn under way: what was asked, with the code it was sent with, and the reply as far as it's written. */
export interface LiveTurn {
	instruction: string;
	code: string;
	text: string;
	/** What Claude has looked up so far, by label. */
	lookups: string[];
	/** Whether Herald has stored the monarch's message (it's in `messages` then). */
	sent: boolean;
}

/** Ids for messages only this page has (a reply stopped part way, before Herald said what it stored). */
let localId = -1;

export class StudioChat {
	messages = $state<StudioMessage[]>([]);
	/** What's being written to send next. */
	composer = $state("");
	live = $state<LiveTurn | null>(null);
	/** Why the last turn got no reply at all (Herald refused it, or couldn't be reached). */
	error = $state<string | null>(null);
	/** Replies whose code waits to be applied: the editor changed while Claude wrote them. */
	heldBack = $state<number[]>([]);
	readonly pending = $derived(this.live !== null);
	/** What the chat has cost so far. */
	readonly cost = $derived(this.messages.reduce((sum, m) => sum + m.cost_usd, 0));

	private controller: AbortController | undefined;
	/** When the last turn was stopped. */
	private stoppedAt = 0;

	/** What each event of a streaming turn does. */
	private readonly on: { [K in StudioTurnEvent["type"]]: (event: Extract<StudioTurnEvent, { type: K }>, live: LiveTurn) => void } = {
		ping: () => {},
		sent: ({ message }, live) => {
			this.messages.push(message);
			live.sent = true;
		},
		title: ({ title }) => this.hooks.named(title),
		lookup: ({ label }, live) => {
			live.lookups.push(label);
		},
		text: ({ text }, live) => {
			live.text += text;
		},
		reply: ({ message }, live) => {
			this.messages.push(message);
			if (message.code === null) return;
			if (appliesAtOnce(live.code, this.hooks.code())) this.hooks.load(message.code);
			else this.heldBack.push(message.id);
		},
	};

	constructor(
		messages: StudioMessage[],
		private readonly hooks: ChatHooks,
	) {
		this.messages = messages;
	}

	/** Sends what's in the composer, with the editor's code, and streams the reply in. */
	async send(): Promise<void> {
		const instruction = this.composer.trim();
		if (!instruction || this.live) return;
		const live: LiveTurn = { instruction, code: this.hooks.code(), text: "", lookups: [], sent: false };
		const controller = new AbortController();
		this.controller = controller;
		this.live = live;
		this.composer = "";
		this.error = null;
		let replied = false;
		const turn = async () => {
			const session = await this.hooks.session();
			await api.stream<StudioTurnEvent>(
				`/api/studio/sessions/${session}/turn`,
				{ instruction, code: live.code },
				(event) => {
					replied ||= event.type === "reply";
					// biome-ignore lint/suspicious/noExplicitAny: each handler takes its own event type
					this.on[event.type](event as any, this.live ?? live);
				},
				{ signal: controller.signal },
			);
		};
		try {
			await turn().catch(async (err) => {
				// Just after a Stop, Herald may still be storing the stopped reply: it's busy for a moment, so try once more.
				if (!(err instanceof ApiError && retriesAfterStop(err.status, this.stoppedAt))) throw err;
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
				await turn();
			});
			if (!replied) throw new Error("Herald stopped answering before the reply was done.");
		} catch (err) {
			if (!controller.signal.aborted) this.failed(live, err);
		} finally {
			if (controller.signal.aborted && !replied) this.keepStopped(this.live ?? live);
			this.live = null;
			this.controller = undefined;
		}
	}

	/** Stops the reply being written: Herald stops Claude and keeps the reply as far as it got. */
	stop(): void {
		if (!this.controller) return;
		this.stoppedAt = Date.now();
		this.controller.abort();
	}

	/** Puts a version's code in the editor. */
	load(message: StudioMessage): void {
		if (message.code === null) return;
		this.hooks.load(message.code);
		this.heldBack = this.heldBack.filter((id) => id !== message.id);
	}

	/** A turn that got no reply: the composer gets its words back if Herald never took them. */
	private failed(live: LiveTurn, err: unknown): void {
		this.error = err instanceof Error ? err.message : "Herald didn't answer.";
		if (!live.sent && !this.composer) this.composer = live.instruction;
	}

	/**
	 * Shows a stopped turn as Herald keeps it (Herald's own copy, with its cost, comes with the session next time). Stopped
	 * before Herald took the message, it's as if it was never sent: its words go back in the composer.
	 */
	private keepStopped(live: LiveTurn): void {
		if (!live.sent) {
			if (!this.composer) this.composer = live.instruction;
			return;
		}
		const local = { session_id: 0, at: Date.now(), code: null, cost_usd: 0, model: null, problems: [] };
		this.messages.push({ ...local, id: localId--, role: "assistant", text: live.text.trim(), lookups: [...live.lookups], status: "stopped" });
	}
}
