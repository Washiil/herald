<script lang="ts">
	import ArrowUp from "@lucide/svelte/icons/arrow-up";
	import Check from "@lucide/svelte/icons/check";
	import Copy from "@lucide/svelte/icons/copy";
	import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
	import SquarePen from "@lucide/svelte/icons/square-pen";
	import Sparkles from "@lucide/svelte/icons/sparkles";
	import Square from "@lucide/svelte/icons/square";
	import { tick, untrack } from "svelte";
	import type { AskRequest, AskResponse, AskTurn } from "$api";
	import { AiRequest } from "#lib/ai.svelte.ts";
	import AiError from "#lib/components/ai-error.svelte";
	import AskAnswer from "#lib/components/ask-answer.svelte";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { usd } from "#lib/format.ts";

	const SUGGESTIONS = [
		"Who spent the most this week?",
		"Which tasks fail most often?",
		"How many DMs did strangers send per day this month?",
		"Which orders are cast most, and by whom?",
	];
	/** How many earlier turns a question is asked after (Herald takes at most 8). */
	const CONTEXT_TURNS = 8;

	/** This visit's conversation, oldest first. Nothing is kept once the page closes. */
	interface Turn {
		id: number;
		question: string;
		/** The turns before it, as Claude was shown them. */
		history: AskTurn[];
		request: AiRequest<AskRequest, AskResponse>;
	}
	let turns = $state<Turn[]>([]);
	let question = $state("");
	let copied = $state<number | null>(null);
	let next = 0;
	let composer: HTMLTextAreaElement | undefined = $state();
	let bottom: HTMLElement | undefined = $state();

	const pending = $derived(turns.some((t) => t.request.pending));
	/** Whether anything has been answered yet, so there's something to follow up on. */
	const answered = $derived(turns.some((t) => t.request.result));
	// Leaving the page stops whatever is still being looked up (and Herald stops Claude).
	$effect(() => () => {
		for (const turn of untrack(() => turns)) turn.request.cancel();
	});

	/** The answered turns before `index`, latest last, as Herald takes them. */
	function historyBefore(index: number): AskTurn[] {
		return turns
			.slice(0, index)
			.flatMap((t) => (t.request.result ? [{ question: t.question, answer: t.request.result.answer }] : []))
			.slice(-CONTEXT_TURNS);
	}

	async function send(text: string, history: AskTurn[]) {
		const request = new AiRequest<AskRequest, AskResponse>("/api/ai/ask");
		turns.push({ id: next++, question: text, history, request });
		await tick();
		bottom?.scrollIntoView({ behavior: "smooth", block: "end" });
		await request.run({ question: text, history });
		await tick();
		bottom?.scrollIntoView({ behavior: "smooth", block: "end" });
	}

	function ask(event?: SubmitEvent) {
		event?.preventDefault();
		const text = question.trim();
		if (!text || pending) return;
		question = "";
		void send(text, historyBefore(turns.length));
	}

	/** Asks a turn's question again, after the same conversation it was asked after. */
	function retry(turn: Turn) {
		void turn.request.run({ question: turn.question, history: turn.history });
	}

	function newChat() {
		for (const turn of turns) turn.request.cancel();
		turns = [];
		composer?.focus();
	}

	async function suggest(text: string) {
		question = text;
		await tick();
		composer?.focus();
	}

	async function copy(turn: Turn) {
		if (!turn.request.result) return;
		await navigator.clipboard.writeText(turn.request.result.answer);
		copied = turn.id;
		setTimeout(() => copied === turn.id && (copied = null), 1500);
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		ask();
	}
</script>

<!-- Exactly the screen below the top bar (the page's padding cancelled): the conversation scrolls, the composer stays put. -->
<div class="-m-4 flex h-[calc(100svh-3rem)] flex-col md:-m-6">
	<div class="flex-1 overflow-y-auto px-4 md:px-6">
	<div class="mx-auto flex min-h-full max-w-3xl flex-col pt-4 md:pt-6">
	{#if turns.length}
		<PageHeader description="Claude reads Herald's database, read-only, to answer. Follow-up questions know what came before.">
			{#snippet actions()}
				<Button variant="outline" size="sm" onclick={newChat}><SquarePen /> New chat</Button>
			{/snippet}
		</PageHeader>
	{/if}

	<div class="flex flex-1 flex-col gap-8 pb-6" aria-live="polite">
		{#each turns as turn (turn.id)}
			{@const r = turn.request}
			<div class="flex justify-end pl-10">
				<p class="max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap wrap-anywhere">{turn.question}</p>
			</div>
			<div class="flex gap-3">
				<BrandMark class="size-7 rounded-md" />
				<div class="grid min-w-0 flex-1 gap-3 pt-0.5">
					{#if r.pending}
						<div class="flex items-center gap-3 text-sm text-muted-foreground" role="status">
							<span class="flex gap-1" aria-hidden="true">
								{#each [0, 150, 300] as delay (delay)}<span class="size-1.5 animate-bounce rounded-full bg-primary/60" style={`animation-delay: ${delay}ms`}></span>{/each}
							</span>
							Querying the database… {r.seconds}s
						</div>
					{:else if r.result}
						<AskAnswer answer={r.result} />
					{:else if r.error}
						<AiError error={r.error} />
					{:else}
						<p class="text-sm text-muted-foreground italic">Stopped.</p>
					{/if}
					{#if !r.pending}
						<div class="flex items-center gap-1 text-xs text-muted-foreground">
							{#if r.result}
								<span class="mr-1 tabular-nums">{usd(r.result.cost)} · {r.result.calls} Claude call{r.result.calls === 1 ? "" : "s"}</span>
								<Button variant="ghost" size="icon-xs" onclick={() => copy(turn)} aria-label="Copy the answer" title="Copy the answer">
									{#if copied === turn.id}<Check />{:else}<Copy />{/if}
								</Button>
							{/if}
							<Button variant="ghost" size="icon-xs" disabled={pending} onclick={() => retry(turn)} aria-label="Ask again" title="Ask again"><RotateCcw /></Button>
						</div>
					{/if}
				</div>
			</div>
		{:else}
			<div class="flex flex-1 flex-col items-center justify-center gap-6 py-10 text-center">
				<span class="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Sparkles class="size-6" /></span>
				<div class="grid gap-1">
					<h1 class="text-2xl font-semibold tracking-tight">What would you like to know?</h1>
					<p class="text-sm text-muted-foreground">Ask about decrees, tasks, spend, people or messages. Claude answers from Herald's database.</p>
				</div>
				<div class="grid w-full gap-2 sm:grid-cols-2">
					{#each SUGGESTIONS as suggestion (suggestion)}
						<button
							type="button"
							class="rounded-xl border bg-card px-4 py-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/30 hover:bg-accent/50 hover:text-foreground"
							onclick={() => suggest(suggestion)}>{suggestion}</button
						>
					{/each}
				</div>
			</div>
		{/each}
		<span bind:this={bottom}></span>
	</div>
	</div>
	</div>

	<form class="mx-auto w-full max-w-[calc(48rem+2rem)] px-4 pt-2 pb-3 md:max-w-[calc(48rem+3rem)] md:px-6 md:pb-4" onsubmit={ask}>
		<div class="flex items-end gap-2 rounded-2xl border bg-card p-2 pl-4 shadow-sm focus-within:border-primary/40 focus-within:ring-3 focus-within:ring-primary/15">
			<textarea
				bind:this={composer}
				bind:value={question}
				{onkeydown}
				rows="1"
				placeholder={answered ? "Ask a follow-up…" : "Ask about Herald's data…"}
				aria-label="Your question"
				maxlength={4000}
				class="max-h-48 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none field-sizing-content placeholder:text-muted-foreground"
			></textarea>
			{#if pending}
				<Button type="button" size="icon" class="rounded-full" onclick={() => turns.at(-1)?.request.cancel()} aria-label="Stop"><Square class="fill-current" /></Button>
			{:else}
				<Button type="submit" size="icon" class="rounded-full" disabled={!question.trim()} aria-label="Ask"><ArrowUp /></Button>
			{/if}
		</div>
		<p class="mt-2 text-center text-xs text-muted-foreground">Read-only: Claude can look, never change. Each answer costs a little, shown under it.</p>
	</form>
</div>
