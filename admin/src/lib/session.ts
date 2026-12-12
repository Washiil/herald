import type { QueryClient } from "@tanstack/svelte-query";
import type { LoggedOut, SessionUser } from "$api";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { api } from "./api.ts";
import { live } from "./live.svelte.ts";
import { isMonarch, mayChange } from "./people.ts";

/**
 * Who the panel is for: who it's signed in as (what GET /api/session said when the signed-in pages loaded), or, while the
 * monarch views the panel as a courtier, that courtier (what their server's GET /api/me said), whose panel it then shows.
 */
export const session = {
	/** Whose panel this is: the signed-in user's, or the courtier's the monarch is viewing it as. Null if Herald didn't say. */
	get user(): SessionUser | null {
		return page.data.user ?? null;
	},
	/** Who is signed in, whoever's panel they're viewing. */
	get viewer(): SessionUser | null {
		return page.data.viewer ?? page.data.user ?? null;
	},
	/** Whether the monarch is viewing the panel as someone else: it's read only meanwhile. */
	get viewingAs(): boolean {
		return !!page.data.viewer && page.data.viewer.id !== page.data.user?.id;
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
		return !this.viewingAs && mayChange(this.user, task);
	},
};

/** Ends the session: forgets everything cached, closes the live stream and goes to the login page. */
export async function logout(client: QueryClient): Promise<void> {
	await api.send<LoggedOut>("POST", "/api/logout").catch(() => {});
	live.close();
	client.clear();
	await goto("/login");
}
