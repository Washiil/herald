/**
 * Editing code that lives on Herald (a task's or an order's): the draft, whether it's unsaved, Herald's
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

export class CodeEditing {
	/** Herald's code the draft started from; null until it loads. */
	base = $state<string | null>(null);
	draft = $state("");
	/** Newer code from Herald that arrived while the draft had unsaved changes, waiting for a decision. */
	theirs = $state<string | null>(null);
	problems = $state<CodeProblem[]>([]);
	readonly dirty = $derived(this.base !== null && this.draft !== this.base);
	/** Only the monarch may change code (Herald refuses a courtier's saves), so a courtier is shown it to read. */
	readonly readOnly = $derived(!session.isMonarch);

	constructor(server: () => string | undefined) {
		$effect(() => {
			const code = server();
			if (code !== undefined) untrack(() => this.receive(code));
		});
		$effect(() => {
			const draft = this.draft;
			if (this.readOnly || untrack(() => this.base) === null) return;
			const controller = new AbortController();
			const timer = setTimeout(() => void this.validate(draft, controller.signal), VALIDATE_MS);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		});
		// Leaving with unsaved changes asks first. (For a reload or closing the tab, cancelling makes
		// SvelteKit ask the browser's own "leave site?" question, through beforeunload.)
		beforeNavigate(({ cancel, willUnload }) => {
			if (!this.dirty) return;
			if (willUnload || !confirm("Leave without saving your changes?")) cancel();
		});
	}

	/** Herald's latest code: loaded quietly unless it would throw away unsaved changes. */
	receive(code: string): void {
		const what = onServerCode(this.base, this.draft, code);
		if (what === "same") return;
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
	}

	private async validate(code: string, signal: AbortSignal): Promise<void> {
		const checked = await api.send<ValidateResponse>("POST", "/api/code/validate", { code }, { signal }).catch(() => null);
		if (checked && !signal.aborted) this.problems = checked.problems;
	}
}
