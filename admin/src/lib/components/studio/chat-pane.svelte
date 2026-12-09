<script lang="ts">
	import MessagesSquare from "@lucide/svelte/icons/messages-square";
	import Search from "@lucide/svelte/icons/search";
	import { type Snippet, tick } from "svelte";
	import type { StudioMessage } from "$api";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import ChatComposer from "#lib/components/chat-composer.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import ChatReply from "#lib/components/studio/chat-reply.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { usd } from "#lib/format.ts";
	import { MOD } from "#lib/keys.ts";
	import type { StudioChat } from "#lib/studio/chat.svelte.ts";
	import { sentWith, versionAction, versionNumbers } from "#lib/studio/versions.ts";

	/**
	 * The Studio's conversation with Claude about the task: what was asked and answered, each reply's version of the code,
	 * the reply being written, and the composer for the next turn (`tools` beside its button). `draft` is the editor's code;
	 * `onchanges` shows a reply's changes (in the Code pane), and `changing` is the reply whose changes are shown.
	 */
	let {
		chat,
		linked,
		draft,
		tools,
		onchanges,
		changing,
	}: { chat: StudioChat; linked: boolean; draft: string; tools?: Snippet; onchanges: (reply: StudioMessage) => void; changing: number | null } = $props();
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
		<p class="max-w-[90%] rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{text}</p>
	</div>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col">
	<div bind:this={scroller} {onscroll} class="min-h-0 flex-1 overflow-y-auto p-3" aria-live="polite">
		{#if !chat.messages.length && !chat.live}
			<div class="flex h-full flex-col items-center justify-center gap-4 p-3 text-center">
				<span class="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary"><MessagesSquare class="size-5" /></span>
				<div class="grid max-w-sm gap-1">
					<h2 class="text-lg font-semibold tracking-tight">{linked ? "What should change?" : "What should the task do?"}</h2>
					<p class="text-sm text-muted-foreground">
						Describe it in plain English. Claude writes the code into the editor, and you refine it turn by turn, by asking again or by editing it yourself.
					</p>
				</div>
			</div>
		{:else}
			<div class="grid gap-5">
				{#each chat.messages as m (m.id)}
					{#if m.role === "user"}
						{@render asked(m.text)}
					{:else}
						<div class="flex gap-2.5">
							<BrandMark class="size-6 rounded-md" />
							<ChatReply
								message={m}
								version={versions.get(m.id)}
								sent={sentWith(chat.messages, m.id)}
								action={m.code === null ? null : versionAction(m.code, draft, chat.heldBack.includes(m.id))}
								onload={() => chat.load(m)}
								onchanges={() => onchanges(m)}
								showing={changing === m.id}
							/>
						</div>
					{/if}
				{/each}
				{#if chat.live}
					{#if !chat.live.sent}{@render asked(chat.live.instruction)}{/if}
					<div class="flex gap-2.5">
						<BrandMark class="size-6 rounded-md" />
						<div class="grid min-w-0 flex-1 gap-2" role="status">
							{#if chat.live.text}<Markdown text={chat.live.text} />{/if}
							{#if chat.live.lookups.length}
								<p class="flex items-center gap-1 text-xs text-muted-foreground"><Search class="size-3" /> Looked up: {chat.live.lookups.join(", ")}</p>
							{/if}
							<span class="flex items-center gap-2 text-xs text-muted-foreground">
								<span class="flex gap-1" aria-hidden="true">
									{#each [0, 150, 300] as delay (delay)}<span class="size-1.5 animate-bounce rounded-full bg-primary/60" style={`animation-delay: ${delay}ms`}></span>{/each}
								</span>
								{chat.live.text ? "Writing…" : "Thinking…"}
							</span>
						</div>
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
		placeholder={replied ? "Ask for a change…" : linked ? "e.g. also ring for Colden, and stop after 5 more" : "e.g. react to every message from Z with a bell"}
		pending={chat.pending}
		onsend={() => void chat.send()}
		onstop={() => chat.stop()}
		{tools}
	>
		{#snippet hint()}
			{#if chat.cost}This session: {usd(chat.cost)} ·{/if}
			<kbd class="font-mono">Enter</kbd> sends (<kbd class="font-mono">{MOD} Enter</kbd> from anywhere) ·
			<kbd class="font-mono">Esc</kbd> stops · <kbd class="font-mono">{MOD} S</kbd> saves
		{/snippet}
	</ChatComposer>
</div>
