<script lang="ts">
	import type { editor } from "monaco-editor";
	import { mode } from "mode-watcher";
	import { onMount } from "svelte";
	import type { CodeProblem } from "$api";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { loadMonaco, type Monaco, READ_ONLY_LANGUAGE } from "#lib/monaco/load.ts";
	import { problemMarkers } from "#lib/monaco/markers.ts";
	import { cn } from "#lib/utils.js";

	interface Props {
		value: string;
		language?: "javascript" | "json";
		readonly?: boolean;
		/** Herald's problems with the code, shown as markers. */
		problems?: CodeProblem[];
		/** Cmd/Ctrl+S. */
		onSave?: () => void;
		/** Cmd/Ctrl+Enter (instead of Monaco's own "insert a line below"). */
		onSubmit?: () => void;
		/** CSS height; the editor fills it. */
		height?: string;
		label: string;
		/** Shown while the editor is empty. */
		placeholder?: string;
		class?: string;
	}

	let {
		value = $bindable(),
		language = "javascript",
		readonly = false,
		problems = [],
		onSave,
		onSubmit,
		height = "100%",
		label,
		placeholder,
		class: className,
	}: Props = $props();

	/** Read-only code is shown as a language that checks nothing (see setup.ts). */
	const shownAs = $derived(readonly && language === "javascript" ? READ_ONLY_LANGUAGE : language);

	let host: HTMLDivElement;
	let monaco = $state<Monaco>();
	let view = $state<editor.IStandaloneCodeEditor>();

	onMount(() => {
		let disposed = false;
		/** The editor's own shortcuts, let go with it. */
		let actions: { dispose(): void }[] = [];
		void loadMonaco().then((m) => {
			if (disposed) return;
			monaco = m;
			view = m.editor.create(host, {
				value,
				language: shownAs,
				readOnly: readonly,
				automaticLayout: true,
				minimap: { enabled: false },
				scrollBeyondLastLine: false,
				fontSize: 13,
				tabSize: 2,
				// Long lines wrap rather than scroll sideways: generated code is often one long line.
				wordWrap: "on",
				ariaLabel: label,
				placeholder,
			});
			view.onDidChangeModelContent(() => (value = view!.getValue()));
			// Actions, not commands: their keys hold only while this editor has focus, and go with it. Ctrl+S is always taken,
			// so the browser's "save page" never opens over an editor, even one with nothing to save.
			const keys = [
				{ id: "herald.save", label: "Save", keybindings: [m.KeyMod.CtrlCmd | m.KeyCode.KeyS], run: () => onSave?.() },
				...(onSubmit ? [{ id: "herald.submit", label: "Send", keybindings: [m.KeyMod.CtrlCmd | m.KeyCode.Enter], run: () => onSubmit?.() }] : []),
			];
			actions = keys.map((action) => view!.addAction(action));
		});
		return () => {
			disposed = true;
			for (const action of actions) action.dispose();
			view?.getModel()?.dispose();
			view?.dispose();
		};
	});

	// Code set from outside (a reload, "Use this", a Studio version) replaces what's shown as one edit, so Ctrl+Z brings the
	// code before it back. (A read-only editor refuses edits, and has nothing to undo: it's simply replaced.)
	$effect(() => {
		const model = view?.getModel();
		if (!view || !model || value === model.getValue()) return;
		if (readonly) {
			view.setValue(value);
			return;
		}
		view.pushUndoStop();
		view.executeEdits("herald", [{ range: model.getFullModelRange(), text: value }]);
		view.pushUndoStop();
	});
	$effect(() => view?.updateOptions({ readOnly: readonly }));
	// An editor that becomes editable (its code has loaded) is checked from then on, and one locked stops being checked.
	$effect(() => {
		const model = view?.getModel();
		if (monaco && model && model.getLanguageId() !== shownAs) monaco.editor.setModelLanguage(model, shownAs);
	});
	$effect(() => monaco?.editor.setTheme(mode.current === "dark" ? "vs-dark" : "vs"));
	$effect(() => {
		const model = view?.getModel();
		if (!monaco || !model) return;
		void value; // markers follow the code's lines
		monaco.editor.setModelMarkers(model, "herald", problemMarkers(problems, model.getLinesContent()));
	});
</script>

<div class={cn("relative overflow-hidden rounded-md border", className)} style:height>
	<div bind:this={host} class="absolute inset-0"></div>
	{#if !view}<Skeleton class="absolute inset-0 rounded-none" aria-label="Loading the editor" />{/if}
</div>
