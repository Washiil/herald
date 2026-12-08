/**
 * What to do when the server's copy of code being edited comes in (on load, after a save, or because it
 * changed elsewhere, say Claude updated the task from Discord). Pure, so `bun test` can check it.
 */
export type Incoming = "same" | "load" | "conflict";

/**
 * `base` is the server's code the editor started from (null before it loaded), `draft` what's in the editor.
 * New code loads quietly unless it would throw away unsaved edits: then it's a conflict to ask about.
 */
export function onServerCode(base: string | null, draft: string, server: string): Incoming {
	if (base === null) return "load";
	if (server === base) return "same";
	if (draft === base || draft === server) return "load"; // nothing unsaved, or the edits are what was saved
	return "conflict";
}
