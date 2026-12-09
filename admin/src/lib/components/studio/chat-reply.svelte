<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import GitCompare from "@lucide/svelte/icons/git-compare";
	import Search from "@lucide/svelte/icons/search";
	import Undo2 from "@lucide/svelte/icons/undo-2";
	import type { StudioMessage } from "$api";
	import Markdown from "#lib/components/markdown.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { modelName, usd } from "#lib/format.ts";
	import { lineChanges, type VersionAction } from "#lib/studio/versions.ts";

	/**
	 * One of Claude's replies in the Studio: its words, then, if it wrote code, that version with Herald's problems with
	 * it, how many lines it changed in the code the turn was sent with (`onchanges` shows them, in the Code pane;
	 * `showing` while it does), and what can be done with it (see versionAction).
	 */
	let {
		message,
		version,
		sent,
		action,
		onload,
		onchanges,
		showing = false,
	}: {
		message: StudioMessage;
		version?: number;
		sent: string | null;
		action: VersionAction | null;
		onload: () => void;
		onchanges: () => void;
		showing?: boolean;
	} = $props();
	const changed = $derived(sent !== null && message.code !== null ? lineChanges(sent, message.code) : null);
</script>

<div class="grid min-w-0 gap-2">
	{#if message.status === "failed"}
		<Alert variant="destructive"><AlertDescription>{message.text}</AlertDescription></Alert>
	{:else if message.text}
		<Markdown text={message.text} />
	{/if}
	{#if message.status === "stopped"}<p class="text-xs text-muted-foreground italic">Stopped before it finished{message.text ? "" : ", before it wrote anything"}.</p>{/if}

	{#if message.problems.length}
		<ul class="grid gap-0.5 text-xs text-destructive" aria-label="Problems with this version">
			{#each message.problems as p, i (i)}<li>{p.line ? `Line ${p.line}: ` : ""}{p.message}</li>{/each}
		</ul>
	{/if}

	{#if message.code !== null && version !== undefined}
		<div class="flex flex-wrap items-center gap-1.5">
			<Badge variant="secondary" class="font-mono">v{version}</Badge>
			{#if action === "current"}
				<span class="flex items-center gap-1 text-xs text-muted-foreground"><Check class="size-3.5" /> In the editor</span>
			{:else if action === "apply"}
				<Button size="xs" onclick={onload} title="The editor changed while Claude wrote this, so it waited: put its code in the editor now">Apply</Button>
				<span class="text-xs text-muted-foreground">You edited the code meanwhile</span>
			{:else if action === "load"}
				<Button size="xs" variant="ghost" onclick={onload} title="Put this version's code back in the editor"><Undo2 /> Load v{version}</Button>
			{/if}
		</div>
		{#if changed}
			<button
				type="button"
				class={["flex w-fit items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground", showing && "bg-muted text-foreground"]}
				aria-pressed={showing}
				onclick={onchanges}
				title="Show what this reply changed in the code it was sent, in the Code pane"
			>
				<span class="font-mono text-emerald-600 dark:text-emerald-400">+{changed.added}</span>
				<span class="font-mono text-red-600 dark:text-red-400">−{changed.removed}</span>
				<span>line{changed.added + changed.removed === 1 ? "" : "s"} ·</span>
				<GitCompare class="size-3.5" />Changes
			</button>
		{/if}
	{/if}

	{#if message.lookups.length}
		<p class="flex items-center gap-1 text-xs text-muted-foreground"><Search class="size-3" /> Looked up: {message.lookups.join(", ")}</p>
	{/if}
	{#if message.cost_usd || message.model}
		<p class="text-xs text-muted-foreground">{[message.cost_usd ? usd(message.cost_usd) : null, message.model ? modelName(message.model) : null].filter(Boolean).join(" · ")}</p>
	{/if}
</div>
