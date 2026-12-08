import { QueryClient } from "@tanstack/svelte-query";
import { ApiError } from "./api.ts";

/** The panel's one query cache. Live events keep it fresh, so it doesn't refetch on focus. */
export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 30_000,
			refetchOnWindowFocus: false,
			// A refusal (4xx) won't change on retry; a server or network failure might.
			retry: (failures, err) => !(err instanceof ApiError && err.status < 500) && failures < 2,
		},
	},
});
