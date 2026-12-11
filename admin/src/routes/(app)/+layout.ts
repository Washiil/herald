import { guildId, type Guild } from "#lib/guild.ts";
import { redirect } from "@sveltejs/kit";
import type { SessionResponse } from "$api";
import { loginPath } from "#lib/api.ts";
import type { LayoutLoad } from "./$types";

/**
 * Every page but the login page needs a session. Checked once, not on each navigation: the URL is read untracked.
 * The session also says who's signed in; if Herald won't say, the panel shows what a courtier sees (it checks every change anyway).
 */
export const load: LayoutLoad = async ({ fetch, url, untrack }) => {
	const res = await fetch("/api/session", { credentials: "same-origin" });
	if (res.status === 401) redirect(307, loginPath(untrack(() => url.pathname + url.search)));
	const body = res.ok ? ((await res.json().catch(() => null)) as SessionResponse | null) : null;
	if (!guildId) redirect(307, "/guilds");
	const guilds: Guild[] = await (await fetch("/api/guilds")).json();
	const guild = guilds.find((g) => g.id === guildId && g.online);
	if (!guild) redirect(307, "/guilds?choose");
	return { user: body?.user ?? null, guild };
};
