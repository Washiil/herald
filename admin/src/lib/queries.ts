/**
 * Every query the panel makes, keyed in one place, so pages and the live event stream (which marks
 * them stale) agree on keys. Add an endpoint here, then use it with createQuery(() => queries.x()).
 */
import { queryOptions } from "@tanstack/svelte-query";
import type { LogsResponse, OverviewResponse } from "$api";
import { api } from "./api.ts";

/** Query keys, by what they cover. A key prefixes every query about that topic. */
export const keys = {
	overview: ["overview"],
	usage: ["usage"],
	users: ["users"],
	inbox: ["inbox"],
	decrees: ["decrees"],
	tasks: ["tasks"],
	orders: ["orders"],
	channels: ["channels"],
	logs: ["logs"],
} as const;

export type Topic = keyof typeof keys;

export const queries = {
	overview: () => queryOptions({ queryKey: keys.overview, queryFn: ({ signal }) => api.get<OverviewResponse>("/api/overview", { signal }) }),
	/** The log lines from before the page opened; newer ones arrive on the event stream. */
	logs: () => queryOptions({ queryKey: keys.logs, queryFn: ({ signal }) => api.get<LogsResponse>("/api/logs", { signal }), staleTime: Number.POSITIVE_INFINITY }),
};
