// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { SessionUser } from "$api";

declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		interface PageData {
			/** Who the panel is signed in as, loaded by the signed-in pages' layout; null if Herald didn't say. */
			user?: SessionUser | null;
		}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
