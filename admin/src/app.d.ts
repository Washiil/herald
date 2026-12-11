// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { FleetServer, SessionUser } from "$api";

declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		interface PageData {
			/**
			 * Whose panel it is, loaded by the signed-in pages' layout: who it's signed in as, or the courtier the monarch is
			 * viewing it as; null if Herald didn't say.
			 */
			user?: SessionUser | null;
			/** Who is signed in, while they view the panel as someone else (`user`); unset otherwise. */
			viewer?: SessionUser | null;
			/** The server the panel is open on, as the switcher last listed it; null where there's none to open. */
			guild?: FleetServer | null;
			/** The servers the signed-in user may open. */
			servers?: FleetServer[];
		}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
