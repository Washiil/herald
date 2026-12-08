/**
 * Monaco, set up for Herald's code. Only ever imported dynamically (see load.ts), so the editor (a few MB)
 * stays out of the pages that don't need it.
 */
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";

/** Each language's worker; everything else uses the plain editor worker. */
const WORKERS: Record<string, new () => Worker> = { json: JsonWorker, typescript: TsWorker, javascript: TsWorker };

self.MonacoEnvironment = { getWorker: (_id, label) => new (WORKERS[label] ?? EditorWorker)() };

/**
 * Task and order code is the body of an async function: a top-level `return` (TS1108), `await` (1375,
 * 1378) or `for await` (1431) is fine there, though Monaco sees a plain script. And Monaco puts every
 * script in one global scope, so two editable models (the code and a copilot's diff) clash over the same
 * names (2300, 2393, 2451); Herald's own syntax check still catches a name declared twice in one snippet.
 */
const FUNCTION_BODY_CODES = [1108, 1375, 1378, 1431, 2300, 2393, 2451];

const js = monaco.typescript.javascriptDefaults;
js.setCompilerOptions({
	allowJs: true,
	checkJs: true,
	allowNonTsExtensions: true,
	target: monaco.typescript.ScriptTarget.ESNext,
	lib: ["esnext"],
});
js.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false, diagnosticCodesToIgnore: FUNCTION_BODY_CODES });

/**
 * Read-only snippets (a decree's code) are shown as "typescript" (READ_ONLY_LANGUAGE in load.ts), which is set up to check syntax only:
 * there's nothing to fix in them, and several on one page would otherwise clash over the same names.
 * Plain JavaScript reads as valid TypeScript here, and the highlighting is the same.
 */
monaco.typescript.typescriptDefaults.setCompilerOptions({ allowJs: true, target: monaco.typescript.ScriptTarget.ESNext, lib: ["esnext"] });
monaco.typescript.typescriptDefaults.setDiagnosticsOptions({
	noSemanticValidation: true,
	noSyntaxValidation: false,
	diagnosticCodesToIgnore: [1108, 1375, 1378, 1431],
});

/** Declares `ctx`, `task` and `discord` (Herald's /api/editor/types) for completion and checking. */
export async function addHeraldTypes(): Promise<void> {
	const res = await fetch("/api/editor/types", { credentials: "same-origin" });
	if (res.ok) js.addExtraLib(await res.text(), "file:///herald-env.d.ts");
}

export { monaco };
