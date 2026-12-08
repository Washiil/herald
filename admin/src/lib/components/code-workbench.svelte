<script lang="ts">
	import type { Snippet } from "svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Resizable from "#lib/components/ui/resizable/index.js";
	import type { CodeEditing } from "#lib/editing.svelte.ts";

	/** A task's or order's code page: a toolbar, the editor on the left, and tabs on the right. */
	let {
		editing,
		thing,
		onsave,
		toolbar,
		side,
	}: { editing: CodeEditing; thing: string; onsave: () => void; toolbar: Snippet; side: Snippet } = $props();
</script>

<div class="grid gap-3">
	<MonarchOnly>
		<div class="flex flex-wrap items-center gap-2">
			{@render toolbar()}
			<Button variant="ghost" disabled={!editing.dirty} onclick={() => editing.revert()}>Revert</Button>
			{#if editing.dirty}<Badge variant="secondary">Unsaved changes</Badge>{/if}
			{#if editing.problems.length}<Badge variant="destructive">{editing.problems.length} problem{editing.problems.length === 1 ? "" : "s"}</Badge>{/if}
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

	<Resizable.PaneGroup direction="horizontal" class="min-h-[32rem] rounded-md">
		<Resizable.Pane defaultSize={60} minSize={30}>
			<CodeEditor bind:value={editing.draft} readonly={editing.readOnly} problems={editing.problems} onSave={onsave} height="calc(100svh - 12rem)" label={`The ${thing}'s code`} />
		</Resizable.Pane>
		<Resizable.Handle withHandle />
		<Resizable.Pane defaultSize={40} minSize={25} class="pl-4">
			<div class="h-[calc(100svh-12rem)] overflow-auto">{@render side()}</div>
		</Resizable.Pane>
	</Resizable.PaneGroup>
</div>
