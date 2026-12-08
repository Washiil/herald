/**
 * What the login page works out: where to go afterwards, the link that starts signing in with Discord, and what each
 * way a Discord sign-in can fail reads as. Pure, so `bun test` can check it.
 */
import type { LoginError } from "$api";

/**
 * What each `?error=` the login page is sent back with reads as. A code Herald adds to LoginError has no line here
 * yet, which svelte-check refuses.
 */
export const LOGIN_ERRORS: Record<LoginError, string> = {
	"discord-off": "Signing in with Discord isn't set up on this Herald.",
	state: "That sign-in didn't start in this browser, or it took too long. Try it again.",
	denied: "You declined at Discord, so nobody was signed in.",
	discord: "Discord couldn't complete the sign-in. Try again in a moment.",
	"not-in-court": "Your Discord account isn't in Herald's court. Ask the monarch to add you.",
};

const UNKNOWN_ERROR = "Signing in didn't work. Try again.";

/** The message for the page's `?error=`, or null if there's none. A code this panel doesn't know (an older panel, a made-up link) gets a general one. */
export function loginErrorMessage(code: string | null): string | null {
	if (!code) return null;
	return Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code as LoginError] : UNKNOWN_ERROR;
}

/**
 * Where to go after signing in: the page's `?next=` if it's a page of this panel, else the overview. Another site
 * ("//elsewhere", "/\elsewhere", "https://elsewhere") isn't, and neither is a path that begins with two slashes once
 * it's resolved ("/.//elsewhere"), which a browser would take for another site again.
 */
export function nextPage(next: string | null, origin: string): string {
	let target: URL;
	try {
		target = new URL(next ?? "/", origin);
	} catch {
		return "/";
	}
	const path = target.pathname + target.search + target.hash;
	return target.origin === origin && !path.startsWith("//") ? path : "/";
}

/** The link that starts signing in with Discord, and comes back to `next` (Herald checks it too). */
export const discordLoginPath = (next: string) => `/api/auth/discord?next=${encodeURIComponent(next)}`;
