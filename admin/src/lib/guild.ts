export type Guild = { id: string; name: string; online: boolean };

// A full navigation between guilds keeps even pending saves bound to the original document.
export const guildId = typeof location === "undefined" ? undefined : /^\/guilds\/(\d+)(?:\/|$)/.exec(location.pathname)?.[1];

export function guildApi(path: string) {
	if (!path.startsWith("/api/") || /^\/api\/(login|logout|bot|auth|session)(\/|\?|$)/.test(path)) return path;
	if (!guildId) throw Error("Select a server first.");
	return `/api/guilds/${guildId}${path.slice(4)}`;
}

export function localPath(path: string) {
	return path.replace(/^\/guilds\/\d+(?=\/|$)/, "").replace(/^\/overview$/, "/") || "/";
}
