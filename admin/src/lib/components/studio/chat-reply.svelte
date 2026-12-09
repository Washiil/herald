<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import GitCompare from "@lucide/svelte/icons/git-compare";
	import Undo2 from "@lucide/svelte/icons/undo-2";
	import type { StudioMessage } from "$api";
	import Markdown from "#lib/components/markdown.svelte";
	import ReplyHeader from "#lib/components/studio/reply-header.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { modelName, usd } from "#lib/format.ts";
	import { lineChanges, type VersionAction } from "#lib/studio/versions.ts";

	/**
	 * One of Claude's replies in the Studio: a header line (what it looked up, the model, the cost), its words, then, if it
	 * wrote code, Herald's problems with that version, its number and how many lines it changed in the code the turn was
	 * sent with ("View diff" shows them, in the Code pane; `showing` while it does), and what can be done with it (see
	 * versionAction: Apply, Restore).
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
	/** The model it was written with and what it cost, after its header. */
	const details = $derived([message.model ? modelName(message.model) : null, message.cost_usd ? usd(message.cost_usd) : null].filter(Boolean).join(" · "));
</script>

<div class="grid min-w-0 gap-1.5">
	<ReplyHeader lookups={message.lookups}>
		{#if details}<span class="text-faint">{details}</span>{/if}
	</ReplyHeader>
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
		<!-- The version it wrote: its number and size, where it stands, and what can be done with it. -->
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
			<span class="font-mono text-foreground">v{version}</span>
			{#if changed}
				<span class="font-mono"><span class="text-success">+{changed.added}</span> <span class="text-destructive">−{changed.removed}</span></span>
			{/if}
			{#if action === "current"}
				<span class="flex items-center gap-1"><Check class="size-3.5" /> In the editor</span>
			{:else if action === "apply"}
				<span>You edited the code meanwhile</span>
			{/if}
			<span class="flex gap-1">
				{#if changed}
					<Button
						size="xs"
						variant="outline"
						class={["h-6 text-[11px]", showing && "bg-accent text-foreground"]}
						aria-pressed={showing}
						onclick={onchanges}
						title="Show what this reply changed in the code it was sent, in the Code pane"><GitCompare /> View diff</Button
					>
				{/if}
				{#if action === "apply"}
					<Button size="xs" class="h-6 text-[11px]" onclick={onload} title="The editor changed while Claude wrote this, so it waited: put its code in the editor now">Apply</Button>
				{:else if action === "load"}
					<Button size="xs" variant="outline" class="h-6 text-[11px]" onclick={onload} title="Put this version's code back in the editor (Ctrl+Z undoes it)"><Undo2 /> Restore</Button>
				{/if}
			</span>
		</div>
	{/if}
</div>
