<script lang="ts">
	import Stethoscope from "@lucide/svelte/icons/stethoscope";
	import type { TriageResponse } from "$api";
	import { AiRequest } from "#lib/ai.svelte.ts";
	import AiCost from "#lib/components/ai-cost.svelte";
	import AiError from "#lib/components/ai-error.svelte";
	import AiPending from "#lib/components/ai-pending.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import { Button } from "#lib/components/ui/button/index.js";

	/** Claude reads what a failed decree or a failing task left behind, and suggests a fix. */
	let {
		subject,
		label = "Diagnose",
		oninstruction,
	}: { subject: { taskId: string } | { commandId: number }; label?: string; oninstruction?: (text: string) => void } = $props();

	const request = new AiRequest<typeof subject, TriageResponse>("/api/ai/triage");
	$effect(() => () => request.cancel()); // leaving stops the request, and Herald stops Claude
	const result = $derived(request.result);
</script>

<div class="grid gap-3">
	<Button class="justify-self-start" variant="outline" disabled={request.pending} onclick={() => request.run(subject)}>
		<Stethoscope />
		{label}
	</Button>
	<AiPending {request} what="Claude is looking into it" />
	<AiError error={request.error} />
	{#if result}
		<Markdown text={result.diagnosis} />
		{#if result.suggestedInstruction}
			<div class="grid gap-2 rounded-md border p-3 text-sm">
				<p><span class="font-medium">Suggested change:</span> {result.suggestedInstruction}</p>
				{#if oninstruction}
					<Button size="sm" class="justify-self-start" onclick={() => oninstruction(result.suggestedInstruction!)}>Hand it to the copilot</Button>
				{/if}
			</div>
		{/if}
		<AiCost spend={result} />
	{/if}
</div>
