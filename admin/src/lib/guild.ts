/**
 * Which server a tab's panel is about, and whose eyes it sees through: both read once from the URL the page loaded at,
 * /guilds/<server>[/as/<courtier>]/<page>, and fixed for the document. Changing either is a full page load (openScope),
 * so nothing still pending (a save going out as the page changes) can land in another server, or as someone else.
 */
export interface Scope {
	/** The server's id; undefined on a URL that names none (the panel then opens one). */
	guild?: string;
	/** The courtier the monarch is viewing the panel as, read only; undefined when they aren't. */
	as?: string;
}

const SCOPE = /^\/guilds\/(\d+)(?:\/as\/(\d+))?(?=\/|$)/;

/** The scope a URL's path names. */
export function scopeOf(pathname: string): Scope {
	const match = SCOPE.exec(pathname);
	return { guild: match?.[1], as: match?.[2] };
}

/** The page's address: none where the panel's unit tests run, on Bun (whose types don't name it either). */
const here = (globalThis as { location?: { pathname: string; assign(url: string): void } }).location;

/** This document's scope. */
export const scope: Readonly<Scope> = here ? scopeOf(here.pathname) : {};
export const guildId = scope.guild;
export const viewAsId = scope.as;

/** The host's own API, the same whatever the server: signing in and out, Herald's face, and the servers themselves. */
const HOST_API = /^\/api\/(login|logout|bot|auth|session|fleet)(\/|\?|$)/;

/** Where an API path goes: the host's own as it is, a server's under /api/guilds/<server>[/as/<courtier>]. */
export function guildApi(path: string, at: Scope = scope): string {
	if (!path.startsWith("/api/") || HOST_API.test(path)) return path;
	if (!at.guild) throw Error("Choose a server first.");
	return `/api/guilds/${at.guild}${at.as ? `/as/${at.as}` : ""}${path.slice(4)}`;
}

/** A page's own path (/tasks; / for the overview): a URL's path with its scope taken off. */
export function localPath(pathname: string): string {
	return pathname.replace(SCOPE, "").replace(/^\/overview$/, "/") || "/";
}

/** The URL path of page `local` (its own path) in `at`: /guilds/<server>[/as/<courtier>]<page>, the overview named so. */
export function scopedPath(local: string, at: Scope = scope): string {
	if (!at.guild) return local;
	return `/guilds/${at.guild}${at.as ? `/as/${at.as}` : ""}${local === "/" ? "/overview" : local}`;
}

/** Whether a URL path already names its scope. */
export const isScoped = (pathname: string): boolean => SCOPE.test(pathname);

/** Opens page `local` (its own path), with `search` (a query, ?…), in another scope, with a full page load. */
export function openScope(at: Scope, local: string, search = ""): void {
	here?.assign(scopedPath(local, at) + search);
}

/**
 * How the open server's worker is doing, by the latest list of servers (`listed`, polled) or else the one the page loaded
 * with (`loaded`): unavailable once the list leaves it out (a courtier no longer in its court, say).
 */
export function openStatus<S extends { id: string; status: string }>(listed: S[] | undefined, loaded: S | null | undefined, id = guildId): S["status"] | undefined {
	if (!listed) return loaded?.status;
	return listed.find((s) => s.id === id)?.status ?? "unavailable";
}

/** Where this browser keeps the server it last opened, which the panel opens when a URL names none. */
const LAST_SERVER = "herald:server";

/** Remembering it is a nicety: a browser that keeps nothing (storage blocked, or none, as under Bun) only forgets. */
export const lastServer = {
	get(): string | null {
		try {
			return globalThis.localStorage?.getItem(LAST_SERVER) ?? null;
		} catch {
			return null;
		}
	},
	set(id: string): void {
		try {
			globalThis.localStorage?.setItem(LAST_SERVER, id);
		} catch {}
	},
};

/**
 * Which of `servers` to open when the URL names none: the one last opened here if it's still among them, else the first
 * running, else the first (the monarch's servers may all be stopped: the panel still opens, to start them).
 */
export function pickServer<S extends { id: string; status: string }>(servers: S[], last: string | null): S | undefined {
	return servers.find((s) => s.id === last) ?? servers.find((s) => s.status === "running") ?? servers[0];
}
