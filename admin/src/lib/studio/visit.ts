/** Which Studio visit a URL belongs to. Pure, so `bun test` can check it; visit.svelte.ts holds the visit itself. */
import type { StudioKind } from "$api";

/** The session a /studio URL's parameter names: null for a new task's or order's (no parameter). Anything but a whole number names none that exists. */
export function namedSession(param: string | undefined): number | null {
	if (param === undefined) return null;
	return /^\d+$/.test(param) ? Number(param) : Number.NaN;
}

/** What a new session builds, by the URL's `?kind=`: a task unless it says order. */
export const newKind = (param: string | null): StudioKind => (param === "order" ? "order" : "task");

/**
 * Whether the visit showing session `shown` (null: a new one's, nothing typed yet, building `shownKind`) goes on when the
 * URL names `named` (a new `kind`'s, when null). Only when it's the same session, which is how the URL catches up once a
 * new visit starts its session; and, while nothing's typed, only for the same kind ("New order" on a new task's starts afresh).
 */
export function keepsVisit(shown: number | null, named: number | null, shownKind: StudioKind = "task", kind: StudioKind = "task"): boolean {
	return shown === named && (named !== null || shownKind === kind);
}
