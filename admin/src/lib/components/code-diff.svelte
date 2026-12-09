<script lang="ts">
	import type { editor } from "monaco-editor";
	import { mode } from "mode-watcher";
	import { onMount } from "svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { loadMonaco, type Monaco } from "#lib/monaco/load.ts";
	import { cn } from "#lib/utils.js";

	/**
	 * Two versions of code, read-only: side by side, or one above the other (`inline`); `auto` lets Monaco go inline when
	 * the room is narrow.
	 */
	let {
		original,
		modified,
		height = "24rem",
		layout = "auto",
		class: className,
	}: { original: string; modified: string; height?: string; layout?: "auto" | "side-by-side" | "inline"; class?: string } = $props();

	let host: HTMLDivElement;
	let monaco = $state<Monaco>();
	let view = $state<editor.IStandaloneDiffEditor>();

	onMount(() => {
		let disposed = false;
		const models: editor.ITextModel[] = [];
		void loadMonaco().then((m) => {
			if (disposed) return;
			monaco = m;
			view = m.editor.createDiffEditor(host, { readOnly: true, automaticLayout: true, renderSideBySide: true, minimap: { enabled: false }, fontSize: 13 });
		});
		return () => {
			disposed = true;
			const model = view?.getModel();
			if (model) models.push(model.original, model.modified);
			view?.dispose();
			for (const m of models) m.dispose();
		};
	});

	$effect(() => {
		if (!monaco || !view) return;
		const before = view.getModel();
		view.setModel({ original: monaco.editor.createModel(original, "javascript"), modified: monaco.editor.createModel(modified, "javascript") });
		before?.original.dispose();
		before?.modified.dispose();
	});
	$effect(() => monaco?.editor.setTheme(mode.current === "dark" ? "vs-dark" : "vs"));
	$effect(() => view?.updateOptions({ renderSideBySide: layout !== "inline", useInlineViewWhenSpaceIsLimited: layout === "auto" }));
</script>

<div class={cn("relative overflow-hidden rounded-md border", className)} style:height aria-label="Current code and the proposed change">
	<div bind:this={host} class="absolute inset-0"></div>
	{#if !view}<Skeleton class="absolute inset-0 rounded-none" />{/if}
</div>
