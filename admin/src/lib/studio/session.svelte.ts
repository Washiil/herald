/**
 * Keeping one Studio session: saving its title, draft, model and the rest as they change (a new task's first change starts
 * its session, which the URL then names), saving what's waiting when the visit ends, and deleting it. The desk makes one
 * as it's set up (deleting is an action, which needs the page's query client from there), calls `leave` from its
 * beforeNavigate, and flushes `saver` itself when the page is hidden.
 */
import type { QueryClient } from "@tanstack/svelte-query";
import type { StudioSessionCreate, StudioSessionDeleted, StudioSessionDetail, StudioSessionHead, StudioSessionPatch } from "$api";
import { type BeforeNavigate, goto } from "$app/navigation";
import { action } from "../actions.svelte.ts";
import { api } from "../api.ts";
import { Autosave } from "../autosave.svelte.ts";
import { keys, queries } from "../queries.ts";
import type { StudioVisit } from "./visit.svelte.ts";

/** What the session is kept with: the visit, where it started, and what it reads from the Studio around it. */
export interface SessionOptions {
	visit: StudioVisit;
	/** The session as the desk opened it (null for a new task's): what Herald has, so only changes are sent. */
	opened: StudioSessionDetail | null;
	client: QueryClient;
	/** What a new task's session starts with: its title and draft as they are now. */
	fresh: () => StudioSessionCreate;
	/** The task it's linked to, if any, for what deleting it says. */
	taskId: () => string | null;
}

export class StudioSession {
	readonly saver: Autosave<StudioSessionPatch>;
	/** Set once this visit is over (leaving, or the session deleted): nothing more may start a session or move the URL. */
	private over = false;
	/** A new task's session, while it's being started: whoever needs it first (a save, a chat turn) starts it, once. */
	private starting: Promise<number> | null = null;
	private readonly remove: ReturnType<typeof action<number, unknown>>;

	constructor(private readonly options: SessionOptions) {
		const { opened } = options;
		this.saver = new Autosave<StudioSessionPatch>({
			save: (changes, how) => this.save(changes, how),
			saved: {
				title: opened?.title ?? "",
				draft: opened?.draft ?? "",
				base: opened?.base ?? null,
				model: opened?.model ?? null,
				effort: opened?.effort ?? null,
				taskId: opened?.task_id ?? null,
				guildId: opened?.guild_id ?? null,
			},
		});
		this.remove = action({
			run: (id: number) => {
				options.client.removeQueries({ queryKey: queries.studioSession(id).queryKey }); // going for good: no point refetching it
				return api.send<StudioSessionDeleted>("DELETE", `/api/studio/sessions/${id}`);
			},
			affects: ["studio"],
			done: () => {
				const taskId = options.taskId();
				return taskId !== null ? `Session deleted; task ${taskId} is untouched.` : "Session deleted.";
			},
		});
	}

	/** The session's id, starting a new task's session (with its title, draft and model as they are now) if it has none. */
	id(how: { keepalive?: boolean } = {}): Promise<number> {
		const { visit, client, fresh } = this.options;
		if (visit.id !== null) return Promise.resolve(visit.id);
		this.starting ??= (async () => {
			const made = await api.send<StudioSessionHead>("POST", "/api/studio/sessions", fresh(), how);
			visit.id = made.id;
			void client.invalidateQueries({ queryKey: keys.studio });
			if (!this.over) await goto(`/studio/${made.id}`, { replace: true, reset: false });
			return made.id;
		})().finally(() => (this.starting = null));
		return this.starting;
	}

	/** The session's id once what's waiting is saved (a new task's session is started first). */
	async saved(): Promise<number> {
		const id = await this.id();
		await this.saver.flush();
		// Background saves report failures through status. A chat turn or deployment must wait for a successful save.
		if (this.saver.status === "failed") throw new Error(this.saver.error ?? "Couldn’t save the Studio session.");
		return id;
	}

	/** Saves what changed; a new task's first change starts its session, which the URL then names. */
	private async save(changes: StudioSessionPatch, { unloading }: { unloading: boolean }): Promise<void> {
		const how = { keepalive: unloading }; // so it outlives a closing page, if it's small enough to (see api.ts)
		const fresh = this.options.visit.id === null && this.starting === null; // starting it here sends the title and draft as they are now
		const id = await this.id(how);
		if (fresh) {
			// Creation only stores the title and draft. Other changes still need a PATCH.
			const { title, draft, ...remaining } = changes;
			if (!Object.keys(remaining).length) return;
			changes = remaining;
		}
		await api.send<StudioSessionHead>("PATCH", `/api/studio/sessions/${id}`, changes, how);
	}

	/**
	 * Before the page navigates (the desk's beforeNavigate): leaving saves what's waiting first, as a request that outlives
	 * the page if it's closing. Unsaved changes after a failed save ask first. Moving to this visit's own URL (once its
	 * session starts) isn't leaving.
	 */
	leave({ to, cancel, willUnload }: BeforeNavigate): void {
		if (to?.route.id === "/(app)/studio/[[session]]" && to.params?.session === String(this.options.visit.id)) return;
		if (this.saver.status === "failed" && (willUnload || !confirm("Your latest changes couldn't be saved. Leave anyway?"))) {
			cancel();
			return;
		}
		this.over = true;
		void this.saver.flush(willUnload);
	}

	/** Deletes the session; what's waiting to save goes with it, but only once it's gone. */
	delete(): void {
		const id = this.options.visit.id;
		if (id === null) return;
		this.remove.mutate(id, {
			onSuccess: () => {
				this.saver.cancel();
				this.over = true;
				void goto("/studio");
			},
		});
	}
}
