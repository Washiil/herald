<script lang="ts">
	import Undo2 from "@lucide/svelte/icons/undo-2";
	import type { Snippet } from "svelte";
	import { IsMobile } from "#lib/hooks/is-mobile.svelte.ts";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Resizable from "#lib/components/ui/resizable/index.js";
	import type { CodeEditing } from "#lib/editing.svelte.ts";

	/** A task's or order's code page: a toolbar, the editor on the left, and tabs on the right (below it on a phone). */
	let {
		editing,
		thing,
		onsave,
		toolbar,
		side,
	}: { editing: CodeEditing; thing: string; onsave: () => void; toolbar: Snippet; side: Snippet } = $props();
	const mobile = new IsMobile();
	/** The editor fits its code: at least 20rem, at most what the screen leaves. */
	const fit = (max: string) => `min(max(20rem, ${editing.draft.split("\n").length * 19 + 24}px), ${max})`;
</script>

<div class="grid gap-3">
	<MonarchOnly>
		<div class="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2">
			{@render toolbar()}
			<Button variant="ghost" disabled={!editing.dirty} onclick={() => editing.revert()} title="Throw away your changes"><Undo2 /> Revert</Button>
			<span class="ml-auto flex flex-wrap items-center gap-2 pr-1 text-xs">
				{#if editing.problems.length}<Badge variant="destructive">{editing.problems.length} problem{editing.problems.length === 1 ? "" : "s"}</Badge>{/if}
				{#if editing.dirty}
					<span class="flex items-center gap-1.5 text-amber-700 dark:text-amber-400"><span class="size-1.5 rounded-full bg-amber-500"></span>Unsaved changes</span>
				{:else}
					<span class="text-muted-foreground">Saved · <kbd class="font-mono">Ctrl S</kbd> saves</span>
				{/if}
			</span>
		</div>
	</MonarchOnly>

	{#if editing.theirs !== null}
		<Alert>
			<AlertDescription class="flex flex-wrap items-center gap-2">
				This {thing} changed since you opened it.
				<Button size="sm" onclick={() => editing.loadTheirs()}>Load theirs</Button>
				<Button size="sm" variant="outline" onclick={() => editing.keepMine()}>Keep mine</Button>
			</AlertDescription>
		</Alert>
	{/if}

	{#if mobile.current}
		<CodeEditor bind:value={editing.draft} readonly={editing.readOnly} problems={editing.problems} onSave={onsave} height={fit("60svh")} label={`The ${thing}'s code`} />
		<div>{@render side()}</div>
	{:else}
		<Resizable.PaneGroup direction="horizontal" class="rounded-md">
			<Resizable.Pane defaultSize={60} minSize={30}>
				<CodeEditor bind:value={editing.draft} readonly={editing.readOnly} problems={editing.problems} onSave={onsave} height={fit("calc(100svh - 14rem)")} label={`The ${thing}'s code`} />
			</Resizable.Pane>
			<Resizable.Handle withHandle />
			<Resizable.Pane defaultSize={40} minSize={25} class="pl-4">
				<div class="max-h-[calc(100svh-14rem)] overflow-auto">{@render side()}</div>
			</Resizable.Pane>
		</Resizable.PaneGroup>
	{/if}
</div>
