<script lang="ts">
	import ArrowUp from "@lucide/svelte/icons/arrow-up";
	import Square from "@lucide/svelte/icons/square";
	import type { Snippet } from "svelte";
	import { Button } from "#lib/components/ui/button/index.js";

	/**
	 * Where a chat's next message is written: Enter sends (Shift Enter is a new line), and while Claude is answering
	 * the send button becomes Stop, as does Esc. Under the message, a row: a `hint` (the keys, say) on the left, the
	 * button on the right.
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
		hint?: Snippet;
		class?: string;
	} = $props();

	const ready = $derived(!disabled && !pending && value.trim() !== "");

	function send(event?: SubmitEvent) {
		event?.preventDefault();
		if (ready) onsend(value.trim());
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === "Escape" && pending) {
			event.preventDefault();
			onstop?.();
			return;
		}
		if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		send();
	}
</script>

<form class={className} onsubmit={send}>
	<div class="grid gap-1 rounded-lg border border-input bg-card px-3 pt-1.5 pb-2 transition-colors focus-within:border-ring">
		<textarea
			bind:this={textarea}
			bind:value
			{onkeydown}
			rows="1"
			{placeholder}
			aria-label={label}
			{maxlength}
			class="max-h-48 min-h-9 resize-none bg-transparent py-1.5 text-sm outline-none field-sizing-content placeholder:text-muted-foreground"
		></textarea>
		<div class="flex items-center gap-2">
			{#if hint}<p class="line-clamp-2 min-w-0 flex-1 text-[11px] text-faint">{@render hint()}</p>{:else}<span class="flex-1"></span>{/if}
			{#if pending}
				<Button type="button" size="icon-xs" onclick={() => onstop?.()} aria-label="Stop" title="Stop (Esc)"><Square class="fill-current" /></Button>
			{:else}
				<Button type="submit" size="icon-xs" disabled={!ready} aria-label={sendLabel} title={disabled ? undefined : `${sendLabel} (Enter)`}><ArrowUp /></Button>
			{/if}
		</div>
	</div>
</form>
