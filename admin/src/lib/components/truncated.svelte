<script lang="ts">
	/** Long text cut to a line, the whole of it a click away. */
	let { text, tone, max = 80 }: { text: string; tone?: "error"; max?: number } = $props();
	let open = $state(false);
	const long = $derived(text.length > max);
</script>

{#if long}
	<button
		type="button"
		class={["text-left", tone === "error" && "text-destructive", !open && "max-w-md truncate"]}
		aria-expanded={open}
		title={open ? "Show less" : "Show all"}
		onclick={() => (open = !open)}
	>
		{open ? text : `${text.slice(0, max)}…`}
	</button>
{:else}
	<span class={tone === "error" ? "text-destructive" : undefined}>{text}</span>
{/if}
