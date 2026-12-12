/**
 * Editing code that lives on Herald (a task's, or a Studio draft of one): the draft, whether it's unsaved, Herald's
 * problems with it as you type, and what to do when the code changes on Herald meanwhile. Create it in a
 * component's script: it sets up effects and a navigation guard there.
 */
import { untrack } from "svelte";
import { beforeNavigate } from "$app/navigation";
import type { CodeProblem, ValidateResponse } from "$api";
import { api, ApiError } from "./api.ts";
import { session } from "./session.ts";
import { onServerCode } from "./sync.ts";

/** How long typing must pause before the code is checked. */
const VALIDATE_MS = 500;

export interface EditingOptions {
	/**
	 * A draft kept elsewhere (a Studio session's, saved as it's typed), and `base`, Herald's code as the draft last matched it
	 * (null when that isn't known). Herald's code is then compared three ways: an untouched draft follows it, an edited one
	 * waits in `theirs`, and with no base known it only becomes the base. `dirty` then means "not live yet".
	 */
	kept?: { draft: string; base: string | null };
	/** Ask before leaving with unsaved changes (the default). Off where the draft keeps itself. */
	guardLeave?: boolean;
	/**
	 * Whether the signed-in person may change this code (for a task's, session.mayChange: its owner or the monarch); left
	 * out, only the monarch. Otherwise it's shown to read, and nothing checks it as it's typed.
	 */
	editable?: () => boolean;
}

export class CodeEditing {
	/** Herald's code the draft started from (or, for a kept draft, what's live); null until it loads. */
	base = $state<string | null>(null);
	draft = $state("");
	/** Newer code from Herald that arrived while the draft had unsaved changes, waiting for a decision. */
	theirs = $state<string | null>(null);
	problems = $state<CodeProblem[]>([]);
	readonly dirty = $derived(this.base !== null && this.draft !== this.base);
	/** Whether the signed-in person may change it (see EditingOptions.editable). */
	private readonly editable: () => boolean = () => session.isMonarch;
	/** Whether it's shown to read only: to whoever may not change it (Herald would refuse their saves). */
	readonly readOnly = $derived(!this.editable());

	/** Whether the draft is kept elsewhere (see EditingOptions.kept). */
	private readonly kept: boolean;

	constructor(server: () => string | undefined, { kept, guardLeave = true, editable }: EditingOptions = {}) {
		this.kept = kept !== undefined;
		if (editable) this.editable = editable;
		if (kept) {
			this.draft = kept.draft;
			this.base = kept.base;
		}
		$effect(() => {
			const code = server();
			if (code !== undefined) untrack(() => this.receive(code));
		});
		$effect(() => {
			const draft = this.draft;
			if (this.readOnly || (untrack(() => this.base) === null && !this.kept)) return;
			const controller = new AbortController();
			const timer = setTimeout(() => void this.validate(draft, controller.signal), VALIDATE_MS);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		});
		// Leaving with unsaved changes asks first. (For a reload or closing the tab, cancelling makes
		// SvelteKit ask the browser's own "leave site?" question, through beforeunload.)
		if (!guardLeave) return;
		beforeNavigate(({ cancel, willUnload }) => {
			if (!this.dirty) return;
			if (willUnload || !confirm("Leave without saving your changes?")) cancel();
		});
	}

	/** Herald's latest code: loaded quietly unless it would throw away unsaved changes. */
	receive(code: string): void {
		const what = onServerCode(this.base, this.draft, code, this.kept);
		if (what === "same") {
			this.theirs = null;
			return;
		}
		if (what === "base") {
			this.base = code;
			return;
		}
		if (what === "conflict") {
			this.theirs = code;
			return;
		}
		this.base = code;
		this.draft = code;
		this.theirs = null;
	}

	/** Throws away the draft for Herald's newer code. */
	loadTheirs(): void {
		if (this.theirs === null) return;
		this.base = this.draft = this.theirs;
		this.theirs = null;
	}

	/** Keeps the draft; saving it will replace Herald's newer code, knowingly. */
	keepMine(): void {
		if (this.theirs === null) return;
		this.base = this.theirs;
		this.theirs = null;
	}

	revert(): void {
		if (this.base !== null) this.draft = this.base;
	}

	/** Herald's problems with code it refused to save, shown as markers. */
	showRefusal(err: Error): void {
		if (err instanceof ApiError && err.body.problems) this.problems = err.body.problems;
	}

	/** Herald now has `code`. */
	saved(code: string): void {
		this.base = code;
		this.theirs = null;
	}

	private async validate(code: string, signal: AbortSignal): Promise<void> {
		const checked = await api.send<ValidateResponse>("POST", "/api/code/validate", { code }, { signal }).catch(() => null);
		if (checked && !signal.aborted) this.problems = checked.problems;
	}
}
