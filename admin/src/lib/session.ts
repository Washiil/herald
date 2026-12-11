import type { QueryClient } from "@tanstack/svelte-query";
import type { LoggedOut, SessionUser } from "$api";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { api } from "./api.ts";
import { live } from "./live.svelte.ts";
import { isMonarch, mayChange } from "./people.ts";

/** Who the panel is signed in as: what GET /api/session said when the signed-in pages loaded. */
export const session = {
	/** Null if Herald didn't say. */
	get user(): SessionUser | null {
		return page.data.user ?? null;
	},
	/**
	 * Whether they're the monarch, who may change anything: what only the monarch may change (the court, blocked channels,
	 * settings) sits behind this, see MonarchOnly. False when it isn't known, which is the safe thing to show.
	 */
	get isMonarch(): boolean {
		return isMonarch(this.user);
	},
	/**
	 * Whether they may change a task (the monarch any, a courtier their own; Herald refuses anything else): what changes one
	 * sits behind this, see CanChange.
	 */
	mayChange(task: { owner_id: string | null }): boolean {
		return mayChange(this.user, task);
	},
};

/** Ends the session: forgets everything cached, closes the live stream and goes to the login page. */
export async function logout(client: QueryClient): Promise<void> {
	await api.send<LoggedOut>("POST", "/api/logout").catch(() => {});
	live.close();
	client.clear();
	await goto("/login");
}
