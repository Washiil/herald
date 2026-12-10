<script lang="ts" generics="T extends string | number | boolean">
	/** A row of mutually exclusive choices, the chosen one raised: presets, filters, effort levels. */
	let {
		options,
		value = $bindable(),
		label,
		disabled = false,
		onchange,
		wrap = false,
	}: {
		options: readonly { value: T; label: string; count?: number }[];
		value: T;
		/** What's being chosen, for screen readers. */
		label: string;
		disabled?: boolean;
		onchange?: (value: T) => void;
		/** Wraps onto more lines when it doesn't fit, rather than scrolling sideways. */
		wrap?: boolean;
	} = $props();
</script>

<div
	role="radiogroup"
	aria-label={label}
	class={["inline-flex w-fit max-w-full items-center gap-0.5 rounded-md border p-0.5 text-xs", wrap ? "flex-wrap" : "h-8 overflow-x-auto"]}
>
	{#each options as option (option.value)}
		{@const chosen = option.value === value}
		<button
			type="button"
			role="radio"
			aria-checked={chosen}
			{disabled}
			class={[
				"inline-flex h-6.5 shrink-0 items-center gap-1.5 rounded-sm px-2.5 font-medium whitespace-nowrap transition-colors disabled:opacity-50",
				chosen ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:text-foreground",
			]}
			onclick={() => {
				value = option.value;
				onchange?.(option.value);
			}}
		>
			{option.label}
			{#if option.count !== undefined}<span class="text-faint tabular-nums">{option.count}</span>{/if}
		</button>
	{/each}
</div>
