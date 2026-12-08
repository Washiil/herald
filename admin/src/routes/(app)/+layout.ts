import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/api.ts";
import type { LayoutLoad } from "./$types";

/** Every page but the login page needs a session. Checked once, not on each navigation: the URL is read untracked. */
export const load: LayoutLoad = async ({ fetch, url, untrack }) => {
	const res = await fetch("/api/session", { credentials: "same-origin" });
	if (res.status === 401) redirect(307, loginPath(untrack(() => url.pathname + url.search)));
};
