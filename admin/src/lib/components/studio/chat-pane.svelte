<script lang="ts">
	import MessagesSquare from "@lucide/svelte/icons/messages-square";
	import ChatComposer from "#lib/components/chat-composer.svelte";

	/** The Studio's conversation with Claude about the task: what was asked and answered, and the composer for the next turn. */
	let { linked }: { linked: boolean } = $props();
	let message = $state("");
</script>

<div class="flex min-h-0 flex-1 flex-col">
	<div class="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-6 text-center">
		<span class="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary"><MessagesSquare class="size-5" /></span>
		<div class="grid max-w-sm gap-1">
			<h2 class="text-lg font-semibold tracking-tight">{linked ? "What should change?" : "What should the task do?"}</h2>
			<p class="text-sm text-muted-foreground">
				Describe it in plain English. Claude writes the code into the editor, and you refine it turn by turn, by asking again or by editing it yourself.
			</p>
		</div>
	</div>
	<ChatComposer
		class="p-3"
		bind:value={message}
		label="Your message to Claude"
		placeholder={linked ? "e.g. also ring for Colden, and stop after 5 more" : "e.g. react to every message from Z with a bell"}
		disabled
		onsend={() => {}}
	>
		{#snippet hint()}Chatting with Claude comes in a later phase.{/snippet}
	</ChatComposer>
</div>
