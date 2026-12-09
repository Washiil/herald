/**
 * One stay in the Studio, from opening it until it shows something else: the session it shows. A new task's visit has
 * none until something is typed, then starts one; the URL then names that session, but it's still the same visit.
 */
import type { StudioKind } from "$api";
import { keepsVisit } from "./visit.ts";

export class StudioVisit {
	/** The session shown, or null while a new task's or order's has nothing typed. */
	id = $state<number | null>(null);

	/** `kind`: what a new session builds (a saved one says itself). */
	constructor(
		id: number | null,
		readonly kind: StudioKind = "task",
	) {
		this.id = id;
	}

	/** The visit for the session the URL names (or a new `kind`'s): `current` if it goes on (see keepsVisit), else a new one. */
	static for(named: number | null, kind: StudioKind, current: StudioVisit | undefined): StudioVisit {
		return current && keepsVisit(current.id, named, current.kind, kind) ? current : new StudioVisit(named, kind);
	}
}
