<script lang="ts">
	import MessagesSquare from "@lucide/svelte/icons/messages-square";
	import { tick } from "svelte";
	import type { StudioKind, StudioMessage } from "$api";
	import ChatComposer from "#lib/components/chat-composer.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import ChatReply from "#lib/components/studio/chat-reply.svelte";
	import ReplyHeader from "#lib/components/studio/reply-header.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { usd } from "#lib/format.ts";
	import { MOD } from "#lib/keys.ts";
	import type { StudioChat } from "#lib/studio/chat.svelte.ts";
	import { sentWith, versionAction, versionNumbers } from "#lib/studio/versions.ts";

	/**
	 * The Studio's conversation with Claude about the task or order: what was asked and answered, each reply's version of the code,
	 * the reply being written, and the composer for the next turn. `draft` is the editor's code;
	 * `onchanges` shows a reply's changes (in the Code pane), and `changing` is the reply whose changes are shown.
	 */
	let {
		chat,
		kind,
		linked,
		draft,
		onchanges,
		changing,
	}: { chat: StudioChat; kind: StudioKind; linked: boolean; draft: string; onchanges: (reply: StudioMessage) => void; changing: number | null } = $props();
	/** What the chat asks first, and the example in its box, before anything's been made and after. */
	const WORDS: Record<StudioKind, { ask: string; example: string; changeExample: string }> = {
		task: { ask: "What should the task do?", example: "e.g. react to every message from Z with a bell", changeExample: "e.g. also ring for Colden, and stop after 5 more" },
		order: { ask: "What should the order do?", example: "e.g. roll a die, or as many dice as it's told", changeExample: "e.g. also take a channel name" },
	};
	const words = $derived(WORDS[kind]);
	const replied = $derived(chat.messages.some((m) => m.role === "assistant"));
	const versions = $derived(versionNumbers(chat.messages));

	/** How close to the bottom counts as reading the latest, so new text keeps it in view. */
	const STICK_PX = 80;
	let scroller = $state<HTMLDivElement>();
	let sticking = true;
	const onscroll = () => {
		if (scroller) sticking = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_PX;
	};
	$effect(() => {
		void chat.messages.length;
		void chat.live?.text;
		void tick().then(() => sticking && scroller?.scrollTo({ top: scroller.scrollHeight }));
	});
</script>

{#snippet asked(text: string)}
	<div class="flex justify-end pl-8">
		<p class="max-w-[85%] rounded-lg bg-accent px-3 py-2 whitespace-pre-wrap wrap-anywhere">{text}</p>
	</div>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col">
	<div bind:this={scroller} {onscroll} class="min-h-0 flex-1 overflow-y-auto p-3" aria-live="polite">
		{#if !chat.messages.length && !chat.live}
			<div class="flex h-full flex-col items-center justify-center gap-4 p-3 text-center">
				<MessagesSquare class="size-5 text-faint" />
				<div class="grid max-w-sm gap-1">
					<h2 class="font-medium">{linked ? "What should change?" : words.ask}</h2>
					<p class="text-muted-foreground">
						Describe it in plain English. Claude writes the code into the editor, and you refine it turn by turn, by asking again or by editing it yourself.
					</p>
				</div>
			</div>
		{:else}
			<div class="grid gap-6">
				{#each chat.messages as m (m.id)}
					{#if m.role === "user"}
						{@render asked(m.text)}
					{:else}
						<ChatReply
								message={m}
								version={versions.get(m.id)}
								sent={sentWith(chat.messages, m.id)}
								action={m.code === null ? null : versionAction(m.code, draft, chat.heldBack.includes(m.id))}
								onload={() => chat.load(m)}
								onchanges={() => onchanges(m)}
								showing={changing === m.id}
							/>
					{/if}
				{/each}
				{#if chat.live}
					{#if !chat.live.sent}{@render asked(chat.live.instruction)}{/if}
					<div class="grid min-w-0 gap-1.5" role="status">
						<ReplyHeader lookups={chat.live.lookups}>
							<span class="animate-pulse">{chat.live.text ? "Writing…" : "Thinking…"}</span>
						</ReplyHeader>
						{#if chat.live.text}<Markdown text={chat.live.text} />{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
	{#if chat.error}
		<Alert variant="destructive" class="mx-3 mb-1 w-auto"><AlertDescription>{chat.error}</AlertDescription></Alert>
	{/if}
	<ChatComposer
		class="px-3 pt-1 pb-3"
		bind:value={chat.composer}
		label="Your message to Claude"
		placeholder={replied ? "Ask for a change…" : linked ? words.changeExample : words.example}
		pending={chat.pending}
		onsend={() => void chat.send()}
		onstop={() => chat.stop()}
	>
		{#snippet hint()}
			<span title={`Enter sends (${MOD} Enter from anywhere, the editor included) · Esc stops · ${MOD} S saves`}>
				<kbd class="font-mono">{MOD} ↵</kbd> send · <kbd class="font-mono">Esc</kbd> stop · <kbd class="font-mono">{MOD} S</kbd> save
			</span>
			{#if chat.cost}<span class="tabular-nums">· {usd(chat.cost)} so far</span>{/if}
		{/snippet}
	</ChatComposer>
</div>
