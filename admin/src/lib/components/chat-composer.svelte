<script lang="ts">
	import ArrowUp from "@lucide/svelte/icons/arrow-up";
	import Square from "@lucide/svelte/icons/square";
	import type { Snippet } from "svelte";
	import { Button } from "#lib/components/ui/button/index.js";

	/**
	 * Where a chat's next message is written: Enter sends (Shift Enter is a new line), and while Claude is answering
	 * the send button becomes Stop. `tools` sits beside the button (pickers, say); `hint` is a line under the box.
	 */
	let {
		value = $bindable(""),
		textarea = $bindable(),
		label,
		placeholder,
		pending = false,
		disabled = false,
		sendLabel = "Send",
		maxlength = 4000,
		onsend,
		onstop,
		tools,
		hint,
		class: className,
	}: {
		value?: string;
		textarea?: HTMLTextAreaElement;
		label: string;
		placeholder: string;
		/** Claude is answering: the button stops it instead. */
		pending?: boolean;
		/** Nothing can be sent yet (the message can still be written). */
		disabled?: boolean;
		sendLabel?: string;
		maxlength?: number;
		/** Called with the message, trimmed; clearing the box is the caller's call. */
		onsend: (text: string) => void;
		onstop?: () => void;
		tools?: Snippet;
		hint?: Snippet;
		class?: string;
	} = $props();

	const ready = $derived(!disabled && !pending && value.trim() !== "");

	function send(event?: SubmitEvent) {
		event?.preventDefault();
		if (ready) onsend(value.trim());
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		send();
	}
</script>

<form class={className} onsubmit={send}>
	<div class="flex items-end gap-2 rounded-2xl border bg-card p-2 pl-4 shadow-sm focus-within:border-primary/40 focus-within:ring-3 focus-within:ring-primary/15">
		<textarea
			bind:this={textarea}
			bind:value
			{onkeydown}
			rows="1"
			{placeholder}
			aria-label={label}
			{maxlength}
			class="max-h-48 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none field-sizing-content placeholder:text-muted-foreground"
		></textarea>
		{@render tools?.()}
		{#if pending}
			<Button type="button" size="icon" class="rounded-full" onclick={() => onstop?.()} aria-label="Stop"><Square class="fill-current" /></Button>
		{:else}
			<Button type="submit" size="icon" class="rounded-full" disabled={!ready} aria-label={sendLabel} title={disabled ? undefined : `${sendLabel} (Enter)`}><ArrowUp /></Button>
		{/if}
	</div>
	{#if hint}<p class="mt-2 text-center text-xs text-muted-foreground">{@render hint()}</p>{/if}
</form>
