/** Loads Monaco on first use, once, with Herald's types: the only way the rest of the panel reaches it. */
export type Monaco = typeof import("monaco-editor");

/** The language read-only snippets are shown as (see setup.ts); a plain string, so it doesn't pull Monaco in. */
export const READ_ONLY_LANGUAGE = "typescript";

/** The editor's theme in each of the panel's modes (defined in setup.ts, on the panel's own greys). */
export const editorTheme = (mode: "light" | "dark" | undefined) => (mode === "dark" ? "herald-dark" : "herald-light");

let loading: Promise<Monaco> | undefined;

export function loadMonaco(): Promise<Monaco> {
	loading ??= import("./setup.ts").then(async ({ monaco, addHeraldTypes }) => {
		await addHeraldTypes().catch(() => {}); // the editor still works without completion for ctx
		return monaco;
	});
	return loading;
}
