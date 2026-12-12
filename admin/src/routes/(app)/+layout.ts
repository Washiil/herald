import { redirect } from "@sveltejs/kit";
import type { FleetResponse, SessionResponse, SessionUser } from "$api";
import { api, loginPath } from "#lib/api.ts";
import { guildId, lastServer, localPath, pickServer, scopedPath, viewAsId } from "#lib/guild.ts";
import type { LayoutLoad } from "./$types";

/** The load's answer while the browser goes to `url` with a full page load (a new scope, see guild.ts): it never comes. */
function leaving(url: string): Promise<never> {
	location.replace(url);
	return new Promise(() => {});
}

/**
 * Every page but the login page needs a session, and a server to be about. Checked once, not on each navigation: the URL is
 * read untracked. The session also says who's signed in; if Herald won't say, the panel shows what a courtier sees (it
 * checks every change anyway).
 *
 * A URL naming no server opens one (see pickServer) at the same page; one naming a server that isn't the user's (any longer)
 * opens another; with none to open, the layout says so. Viewing the panel as someone (the monarch only, a courtier of a
 * server that runs) loads who they are, and is left for the monarch's own panel if they can't be viewed as.
 */
export const load: LayoutLoad = async ({ fetch, url, untrack }) => {
	const res = await fetch("/api/session", { credentials: "same-origin" });
	if (res.status === 401) redirect(307, loginPath(untrack(() => url.pathname + url.search + location.hash)));
	const body = res.ok ? ((await res.json().catch(() => null)) as SessionResponse | null) : null;
	const user = body?.user ?? null;
	const listed = await fetch("/api/fleet", { credentials: "same-origin" });
	const servers = listed.ok ? ((await listed.json()) as FleetResponse) : [];
	const [local, suffix] = untrack(() => [localPath(url.pathname), url.search + location.hash]);

	const guild = servers.find((s) => s.id === guildId) ?? null;
	if (!guild) {
		const pick = pickServer(servers, lastServer.get());
		if (pick) {
			// A detail id or Studio task from an inaccessible server can mean something else in the fallback server.
			if (guildId) return leaving(scopedPath("/", { guild: pick.id }));
			return leaving(scopedPath(local, { guild: pick.id }) + suffix);
		}
		return { user, guild: null, servers };
	}
	lastServer.set(guild.id);
	if (!viewAsId) return { user, guild, servers };

	const viewed = user?.role === "monarch" && guild.status === "running" ? await api.get<SessionUser>("/api/me").catch(() => null) : null;
	if (viewed?.role !== "courtier") return leaving(scopedPath(local, { guild: guild.id }) + suffix);
	return { user: viewed, viewer: user, guild, servers };
};
