import type { QueryClient } from "@tanstack/svelte-query";
import { goto } from "$app/navigation";
import { api } from "./api.ts";
import { live } from "./live.svelte.ts";

/** Ends the session: forgets everything cached, closes the live stream and goes to the login page. */
export async function logout(client: QueryClient): Promise<void> {
	await api.send("POST", "/api/logout").catch(() => {});
	live.close();
	client.clear();
	await goto("/login");
}
