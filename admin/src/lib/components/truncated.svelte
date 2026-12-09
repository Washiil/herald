<script lang="ts">
	/**
	 * Long text cut to a line. With `expand` the whole of it is a click away; without (in a row that opens a
	 * page) it shows on hover.
	 */
	let {
		text,
		tone,
		max = 80,
		expand = true,
		width = "max-w-[50vw] md:max-w-md",
	}: { text: string; tone?: "error"; max?: number; expand?: boolean; /** How wide it may grow before it's cut. */ width?: string } = $props();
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
	<span class={["block truncate", width, tone === "error" && "text-destructive"]} title={long ? text : undefined}>{text}</span>
{/if}
