<script lang="ts">
	import Undo2 from "@lucide/svelte/icons/undo-2";
	import type { Snippet } from "svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import ProblemsBadge from "#lib/components/problems-badge.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import type { CodeEditing } from "#lib/editing.svelte.ts";
	import { MOD } from "#lib/keys.ts";

	let { editing, onsave, toolbar }: { editing: CodeEditing; onsave: () => void; toolbar: Snippet } = $props();
	/** The editor fits its code: at least 20rem, at most what the screen leaves. */
	const fit = (max: string) => `min(max(20rem, ${editing.draft.split("\n").length * 19 + 24}px), ${max})`;
</script>

<div class="grid gap-3">
	{#if !editing.readOnly}
		<div class="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2">
			{@render toolbar()}
			<Button variant="ghost" disabled={!editing.dirty} onclick={() => editing.revert()} title="Throw away your changes"><Undo2 /> Revert</Button>
			<span class="ml-auto flex flex-wrap items-center gap-2 pr-1 text-xs">
				<ProblemsBadge problems={editing.problems} />
				{#if editing.dirty}
					<span class="flex items-center gap-1.5 text-warning"><span class="size-1.5 rounded-full bg-warning"></span>Unsaved changes</span>
				{:else}
					<span class="text-muted-foreground">Saved · <kbd class="font-mono">{MOD} S</kbd> saves</span>
				{/if}
			</span>
		</div>
	{/if}

	{#if editing.theirs !== null}
		<Alert>
			<AlertDescription class="flex flex-wrap items-center gap-2">
				This task changed since you opened it.
				<Button size="sm" onclick={() => editing.loadTheirs()}>Load theirs</Button>
				<Button size="sm" variant="outline" onclick={() => editing.keepMine()}>Keep mine</Button>
			</AlertDescription>
		</Alert>
	{/if}

	<CodeEditor
		bind:value={editing.draft}
		readonly={editing.readOnly}
		problems={editing.problems}
		onSave={onsave}
		height={fit("min(70svh, calc(100svh - 6rem))")}
		label="The task's code"
	/>
</div>
