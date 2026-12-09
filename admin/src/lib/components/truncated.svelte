<script lang="ts">
	/**
	 * Long text cut to a line. With `expand` the whole of it is a click away; without (in a row that opens a
	 * page) it shows on hover.
	 */
	let { text, tone, max = 80, expand = true }: { text: string; tone?: "error"; max?: number; expand?: boolean } = $props();
	let open = $state(false);
	const long = $derived(text.length > max);
</script>

{#if long && expand}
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
	<span class={["block max-w-[50vw] truncate md:max-w-xl", tone === "error" && "text-destructive"]} title={long ? text : undefined}>{text}</span>
{/if}
