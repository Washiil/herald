import { redirect } from "@sveltejs/kit";
import type { StudioOpenRequest, StudioSessionHead } from "$api";
import { api } from "#lib/api.ts";
import type { PageLoad } from "./$types";

/** What each way of opening something in the Studio asks Herald for, and how a failure names what was asked for. */
const OPENS: { param: string; request: (value: string) => StudioOpenRequest; named: (value: string) => string }[] = [
	{ param: "task", request: (taskId) => ({ taskId }), named: (id) => `Task ${id}` },
	{ param: "order", request: (orderName) => ({ orderName }), named: (name) => `Order "${name}"` },
];

/** `?task=<id>` or `?order=<name>` opens that one in the Studio: its latest session, or a new one from its code. */
export const load: PageLoad = async ({ url }) => {
	const open = OPENS.find((o) => url.searchParams.has(o.param));
	if (!open) return { failed: undefined };
	const value = url.searchParams.get(open.param)!;
	let opened: StudioSessionHead;
	try {
		opened = await api.send<StudioSessionHead>("POST", "/api/studio/open", open.request(value));
	} catch (err) {
		return { failed: `${open.named(value)}: ${(err as Error).message}` };
	}
	redirect(307, `/studio/${opened.id}`);
};
