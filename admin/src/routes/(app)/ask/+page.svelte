<script lang="ts">
	import { untrack } from "svelte";
	import type { AskResponse } from "$api";
	import { AiRequest } from "#lib/ai.svelte.ts";
	import AiError from "#lib/components/ai-error.svelte";
	import AiPending from "#lib/components/ai-pending.svelte";
	import AskAnswer from "#lib/components/ask-answer.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { Textarea } from "#lib/components/ui/textarea/index.js";

	const EXAMPLES = [
		"Who spent the most this week?",
		"Which tasks fail most often?",
		"How many DMs did strangers send per day this month?",
		"Which orders are cast most, and by whom?",
	];

	/** This visit's questions, newest first. Nothing is kept once the page closes. */
	interface Exchange {
		id: number;
		question: string;
		request: AiRequest<{ question: string }, AskResponse>;
	}
	let history = $state<Exchange[]>([]);
	let question = $state("");
	let next = 0;
	// Leaving the page stops whatever is still being looked up (and Herald stops Claude).
	$effect(() => () => {
		for (const exchange of untrack(() => history)) exchange.request.cancel();
	});

	function ask(event?: SubmitEvent) {
		event?.preventDefault();
		const text = question.trim();
		if (!text) return;
		const request = new AiRequest<{ question: string }, AskResponse>("/api/ai/ask");
		history = [{ id: next++, question: text, request }, ...history];
		question = "";
		void request.run({ question: text });
	}
</script>

<div class="grid max-w-5xl gap-4">
	<form class="grid gap-2" onsubmit={ask}>
		<Label for="question">Ask about Herald's data</Label>
		<Textarea
			id="question"
			rows={2}
			placeholder="Claude answers by reading Herald's database (read-only)."
			bind:value={question}
			onkeydown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && ask()}
		/>
		<div class="flex flex-wrap items-center gap-2">
			<Button type="submit" disabled={!question.trim()}>Ask</Button>
			{#each EXAMPLES as example (example)}
				<Button type="button" size="sm" variant="ghost" onclick={() => (question = example)}>{example}</Button>
			{/each}
		</div>
	</form>

	{#each history as exchange (exchange.id)}
		<Card.Root>
			<Card.Header><Card.Title class="text-base">{exchange.question}</Card.Title></Card.Header>
			<Card.Content class="grid gap-3">
				<AiPending request={exchange.request} what="Claude is looking it up" />
				<AiError error={exchange.request.error} />
				{#if exchange.request.result}<AskAnswer answer={exchange.request.result} />{/if}
				{#if !exchange.request.pending && !exchange.request.result && !exchange.request.error}
					<p class="text-sm text-muted-foreground">Cancelled.</p>
				{/if}
			</Card.Content>
		</Card.Root>
	{:else}
		<p class="text-sm text-muted-foreground">Ask anything about decrees, tasks, spend, users or messages. Answers cost a little, shown under each.</p>
	{/each}
</div>
