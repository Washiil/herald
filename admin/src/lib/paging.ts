/** Pure helpers for lists the panel loads page by page ("Load more"). No Svelte here, so `bun test` can check them. */

interface Paged {
	pages: unknown[];
	pageParams: unknown[];
}

function isPaged(data: unknown): data is Paged {
	return !!data && typeof data === "object" && "pages" in data && "pageParams" in data;
}

/** Paged data cut back to its first page; anything else as it is. */
export function firstPageOnly<T>(data: T): T {
	if (!isPaged(data)) return data;
	return { ...data, pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) };
}

/**
 * What news does to a cached list. Refetch it, unless the reader loaded more than one page: refetching
 * would reload every page (or, cut back, lose their place), so it's only marked stale, and they're told
 * how much is new.
 */
export function onNews(data: unknown): "refetch" | "hold" {
	return isPaged(data) && data.pages.length > 1 ? "hold" : "refetch";
}
