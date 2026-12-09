/** A typed fetch for Herald's admin API. A 401 sends the browser to the login page. */
import { goto } from "$app/navigation";
import type { ApiError as ApiErrorBody, LoginRequest } from "$api";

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

async function request<T>(method: Method, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
	const payload = method === "GET" ? undefined : JSON.stringify(body ?? {});
	const keepalive = !!opts.keepalive && new TextEncoder().encode(payload).length <= KEEPALIVE_MAX_BYTES;
	const res = await fetch(path, {
		method,
		signal: opts.signal,
		keepalive,
		credentials: "same-origin",
		// Changes must be JSON (Herald refuses anything else, as a guard against cross-site forms).
		headers: { "content-type": "application/json" },
		body: payload,
	});
	const data = await res.json().catch(() => ({ error: res.statusText || `HTTP ${res.status}` }));
	if (res.status === 401 && opts.onUnauthorized !== "throw") void goto(loginPath(location.pathname + location.search));
	if (!res.ok) throw new ApiError(res.status, data as ApiErrorBody);
	return data as T;
}

export const api = {
	get: <T>(path: string, opts: { signal?: AbortSignal } = {}) => request<T>("GET", path, undefined, opts),
	send: <T>(method: Exclude<Method, "GET">, path: string, body?: unknown, opts: { signal?: AbortSignal; keepalive?: boolean } = {}) =>
		request<T>(method, path, body, opts),
	/** Logging in: a wrong token is an error to show, not a reason to go to the login page. */
	login: <T>(token: string) => request<T>("POST", "/api/login", { token } satisfies LoginRequest, { onUnauthorized: "throw" }),
};
