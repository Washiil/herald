/** A typed fetch for Herald's admin API. A 401 sends the browser to the login page. */
import { goto } from "$app/navigation";
import type { ApiError as ApiErrorBody, LoginRequest } from "$api";
import { guildApi, viewAsId } from "./guild.ts";
import { takeLines } from "./ndjson.ts";

/** A failed API call: its status and the body Herald sent ({error, issues?, problems?}). */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly body: ApiErrorBody,
	) {
		super(body.error);
		this.name = "ApiError";
	}
}

/** `path` with the given query parameters; undefined ones are left out. */
export function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
	const text = query.toString();
	return text ? `${path}?${text}` : path;
}

/** The login page, coming back to `next` afterwards. */
export function loginPath(next: string): string {
	return `/login?next=${encodeURIComponent(next)}`;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Browsers refuse a keepalive request whose body is over 64 KB, so a bigger one goes as an ordinary request. */
const KEEPALIVE_MAX_BYTES = 60_000;

interface RequestOptions {
	onUnauthorized?: "login" | "throw";
	/** Aborts the request (TanStack Query passes one, so a superseded refetch stops). */
	signal?: AbortSignal;
	/** Lets the request finish after the page has gone (a last save as the tab closes), if its body is small enough to. */
	keepalive?: boolean;
}

/** What a change tried while the monarch views the panel as someone else is answered with: Herald refuses it too. */
const READ_ONLY: ApiErrorBody = { error: "Viewing the panel as someone else is read only: stop viewing to change anything." };

/**
 * Sends a request as Herald takes it: JSON, with the session cookie, to the open server (see guildApi). A change to the
 * server while viewing the panel as someone else isn't sent.
 */
function call(method: Method, path: string, body: unknown, opts: RequestOptions): Promise<Response> {
	const url = guildApi(path);
	if (viewAsId && method !== "GET" && url !== path) return Promise.resolve(Response.json(READ_ONLY, { status: 403 }));
	const payload = method === "GET" ? undefined : JSON.stringify(body ?? {});
	const keepalive = !!opts.keepalive && new TextEncoder().encode(payload).length <= KEEPALIVE_MAX_BYTES;
	return fetch(url, {
		method,
		signal: opts.signal,
		keepalive,
		credentials: "same-origin",
		// Changes must be JSON (Herald refuses anything else, as a guard against cross-site forms).
		headers: { "content-type": "application/json" },
		body: payload,
	});
}

/** A response's JSON body, or an error body saying what it was if it has none. */
const bodyOf = (res: Response): Promise<unknown> => res.json().catch(() => ({ error: res.statusText || `HTTP ${res.status}` }));

/** The ApiError for a failed response, once a 401 has sent the browser to the login page (unless told not to). */
function refusal(res: Response, data: unknown, opts: RequestOptions): ApiError {
	if (res.status === 401 && opts.onUnauthorized !== "throw") void goto(loginPath(location.pathname + location.search + location.hash));
	return new ApiError(res.status, data as ApiErrorBody);
}

async function request<T>(method: Method, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
	const res = await call(method, path, body, opts);
	const data = await bodyOf(res);
	if (!res.ok) throw refusal(res, data, opts);
	return data as T;
}

/** POSTs `body` and hands each line of the newline-delimited JSON answer to `onEvent` as it arrives; resolves when it ends. */
async function stream<Event>(path: string, body: unknown, onEvent: (event: Event) => void, opts: { signal?: AbortSignal } = {}): Promise<void> {
	const res = await call("POST", path, body, opts);
	if (!res.ok || !res.body) throw refusal(res, await bodyOf(res), opts);
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	let rest = "";
	for (;;) {
		const { done, value } = await reader.read();
		const taken = takeLines(rest, done ? "\n" : value);
		rest = taken.rest;
		for (const line of taken.lines) onEvent(JSON.parse(line) as Event);
		if (done) return;
	}
}

export const api = {
	get: <T>(path: string, opts: { signal?: AbortSignal } = {}) => request<T>("GET", path, undefined, opts),
	send: <T>(method: Exclude<Method, "GET">, path: string, body?: unknown, opts: { signal?: AbortSignal; keepalive?: boolean } = {}) =>
		request<T>(method, path, body, opts),
	stream,
	/** Logging in: a wrong token is an error to show, not a reason to go to the login page. */
	login: <T>(token: string) => request<T>("POST", "/api/login", { token } satisfies LoginRequest, { onUnauthorized: "throw" }),
};
