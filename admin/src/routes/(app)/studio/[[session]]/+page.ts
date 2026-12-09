import { redirect } from "@sveltejs/kit";
import type { StudioOpenRequest, StudioSessionHead } from "$api";
import { api } from "#lib/api.ts";
import type { PageLoad } from "./$types";

/** `?task=<id>` opens that task in the Studio: its latest session, or a new one from its code. */
export const load: PageLoad = async ({ url }) => {
	const taskId = url.searchParams.get("task");
	if (!taskId) return { failed: undefined };
	let opened: StudioSessionHead;
	try {
		opened = await api.send<StudioSessionHead>("POST", "/api/studio/open", { taskId } satisfies StudioOpenRequest);
	} catch (err) {
		return { failed: `Task ${taskId}: ${(err as Error).message}` };
	}
	redirect(307, `/studio/${opened.id}`);
};
