<script lang="ts" generics="T extends string | number | boolean">
	import type { Snippet } from "svelte";

	/** A row of mutually exclusive choices, the chosen one raised: presets, filters, effort levels. */
	let {
		options,
		value = $bindable(),
		label,
		disabled = false,
		onchange,
		item,
		wrap = false,
	}: {
		options: readonly { value: T; label: string; count?: number }[];
		value: T;
		/** What's being chosen, for screen readers. */
		label: string;
		disabled?: boolean;
		onchange?: (value: T) => void;
		/** Draws an option's content, in place of its label (and count). */
		item?: Snippet<[{ value: T; label: string; count?: number }]>;
		/** Wraps onto more lines when it doesn't fit, rather than scrolling sideways. */
		wrap?: boolean;
	} = $props();
</script>

<div
	role="radiogroup"
	aria-label={label}
	class={["inline-flex w-fit max-w-full items-center gap-0.5 rounded-lg bg-muted p-0.5 text-sm", wrap ? "flex-wrap" : "h-8 overflow-x-auto"]}
>
	{#each options as option (option.value)}
		{@const chosen = option.value === value}
		<button
			type="button"
			role="radio"
			aria-checked={chosen}
			{disabled}
			class={[
				"inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-medium whitespace-nowrap transition-colors disabled:opacity-50",
				chosen ? "bg-background text-foreground shadow-sm dark:bg-input/50" : "text-muted-foreground hover:text-foreground",
			]}
			onclick={() => {
				value = option.value;
				onchange?.(option.value);
			}}
		>
			{#if item}
				{@render item(option)}
			{:else}
				{option.label}
				{#if option.count !== undefined}<span class="text-xs text-muted-foreground tabular-nums">{option.count}</span>{/if}
			{/if}
		</button>
	{/each}
</div>
