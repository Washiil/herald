/**
 * One stay in the Studio, from opening it until it shows something else: the session it shows. A new task's visit has
 * none until something is typed, then starts one; the URL then names that session, but it's still the same visit.
 */
export class StudioVisit {
	/** The session shown, or null while a new task's has nothing typed. */
	id = $state<number | null>(null);

	constructor(id: number | null) {
		this.id = id;
	}

	/**
	 * The visit for the session the URL names: `current` only while it's the session it shows (which is how the URL catches
	 * up once a new task's visit starts its session), else a new one. A NaN (no such session) never matches, not even itself.
	 */
	static for(named: number | null, current: StudioVisit | undefined): StudioVisit {
		return current && current.id === named ? current : new StudioVisit(named);
	}
}
