/**
 * One stay in the Studio, from opening it until it shows something else: the session it shows. A new task's visit has
 * none until something is typed, then starts one; the URL then names that session, but it's still the same visit.
 */
import { keepsVisit } from "./visit.ts";

export class StudioVisit {
	/** The session shown, or null while a new task's has nothing typed. */
	id = $state<number | null>(null);

	constructor(id: number | null) {
		this.id = id;
	}

	/** The visit for the session the URL names: `current` if it goes on (see keepsVisit), else a new one. */
	static for(named: number | null, current: StudioVisit | undefined): StudioVisit {
		return current && keepsVisit(current.id, named) ? current : new StudioVisit(named);
	}
}
