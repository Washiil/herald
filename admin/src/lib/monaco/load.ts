/** Loads Monaco on first use, once, with Herald's types: the only way the rest of the panel reaches it. */
export type Monaco = typeof import("monaco-editor");

/** The language read-only snippets are shown as (see setup.ts); a plain string, so it doesn't pull Monaco in. */
export const READ_ONLY_LANGUAGE = "typescript";

let loading: Promise<Monaco> | undefined;

export function loadMonaco(): Promise<Monaco> {
	loading ??= import("./setup.ts").then(async ({ monaco, addHeraldTypes }) => {
		await addHeraldTypes().catch(() => {}); // the editor still works without completion for ctx
		return monaco;
	});
	return loading;
}
