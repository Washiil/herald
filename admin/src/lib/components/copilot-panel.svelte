<script lang="ts">
	import type { CopilotChange, CopilotExplanation, CopilotRequest } from "$api";
	import { AiRequest } from "#lib/ai.svelte.ts";
	import AiCost from "#lib/components/ai-cost.svelte";
	import AiError from "#lib/components/ai-error.svelte";
	import AiPending from "#lib/components/ai-pending.svelte";
	import CodeDiff from "#lib/components/code-diff.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { Textarea } from "#lib/components/ui/textarea/index.js";

	/**
	 * Claude proposes a change to the code in the editor (saved or not), or explains it. A proposal is only
	 * ever copied into the editor ("Use this"); saving it is the reader's call.
	 */
	let {
		kind,
		id,
		code,
		instruction = $bindable(""),
		onuse,
	}: { kind: CopilotRequest["kind"]; id: string; code: string; instruction?: string; onuse: (code: string) => void } = $props();

	const request = new AiRequest<CopilotRequest, CopilotChange | CopilotExplanation>("/api/ai/code");
	$effect(() => () => request.cancel()); // leaving stops the request, and Herald stops Claude
	/** The code the last question was about, for the diff. */
	let asked = $state("");

	function ask(mode: CopilotRequest["mode"]) {
		asked = code;
		void request.run({ kind, id, mode, instruction: instruction.trim(), code });
	}

	const result = $derived(request.result);
</script>

<div class="grid gap-3">
	<div class="grid gap-2">
		<Label for="copilot-instruction">What should change?</Label>
		<Textarea id="copilot-instruction" rows={3} placeholder="e.g. also ring for Colden, and stop after 5 more" bind:value={instruction} />
	</div>
	<div class="flex gap-2">
		<Button disabled={request.pending || !instruction.trim()} onclick={() => ask("change")}>Propose a change</Button>
		<Button variant="outline" disabled={request.pending} onclick={() => ask("explain")}>Explain the code</Button>
	</div>
	<AiPending {request} what="Claude is reading the code" />
	<AiError error={request.error} />

	{#if result && "code" in result}
		<Markdown text={result.summary} />
		{#if result.problems.length}
			<ul class="text-sm text-destructive" aria-label="Problems with the proposal">
				{#each result.problems as p, i (i)}<li>{p.line ? `Line ${p.line}: ` : ""}{p.message}</li>{/each}
			</ul>
		{/if}
		<CodeDiff original={asked} modified={result.code} />
		<div class="flex items-center gap-3">
			<Button onclick={() => onuse(result.code)}>Use this</Button>
			<span class="text-xs text-muted-foreground">Copies it into the editor; nothing is saved until you save.</span>
		</div>
		<AiCost spend={result} />
	{:else if result}
		<Markdown text={result.explanation} />
		<AiCost spend={result} />
	{/if}
</div>
