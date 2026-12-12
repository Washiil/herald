/**
 * Moving the panel to another scope (see guild.ts): another server, or another person's eyes. Each is a full page load, on
 * the section that was open, as a detail page (a task, a Studio session) is one server's or one person's own.
 */
import { guildId, localPath, openScope } from "./guild.ts";
import { pageOf } from "./nav.ts";

/** The section `pathname` is in, or the overview where `courtier` (someone being viewed as) couldn't open it. */
function sectionOf(pathname: string, courtier = false): string {
	const page = pageOf(pathname);
	return page && !(courtier && page.monarchOnly) ? page.href : "/";
}

/** Opens server `id`, as yourself (viewing as someone ends: the court is each server's own). */
export function openServer(id: string, pathname = location.pathname): void {
	if (id !== guildId) openScope({ guild: id }, sectionOf(pathname));
}

/** Opens the panel as courtier `id` sees it, read only. */
export function viewAs(id: string, pathname = location.pathname): void {
	openScope({ guild: guildId, as: id }, sectionOf(pathname, true));
}

/** Back to the monarch's own panel, on the very page that was open (they may see all of it). */
export function stopViewing(pathname = location.pathname, search = location.search + location.hash): void {
	openScope({ guild: guildId }, localPath(pathname), search);
}
