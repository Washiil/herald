import type { QueryClient } from "@tanstack/svelte-query";
import type { SessionUser } from "$api";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { api } from "./api.ts";
import { live } from "./live.svelte.ts";
import { isMonarch } from "./people.ts";

/** Who the panel is signed in as: what GET /api/session said when the signed-in pages loaded. */
export const session = {
	/** Null if Herald didn't say. */
	get user(): SessionUser | null {
		return page.data.user ?? null;
	},
	/**
	 * Whether they may change things. Only the monarch may (Herald refuses a courtier's changes too), so what changes
	 * something sits behind this: see MonarchOnly. False when it isn't known, which is the safe thing to show.
	 */
	get isMonarch(): boolean {
		return isMonarch(this.user);
	},
};

/** Ends the session: forgets everything cached, closes the live stream and goes to the login page. */
export async function logout(client: QueryClient): Promise<void> {
	await api.send("POST", "/api/logout").catch(() => {});
	live.close();
	client.clear();
	await goto("/login");
}
