<script lang="ts">
	/** Long text cut to a line (in a row that opens a page), the whole of it on hover. */
	let {
		text,
		tone,
		max = 80,
		width = "max-w-[50vw] md:max-w-md",
	}: { text: string; tone?: "error"; /** How long it may be before hovering shows the rest. */ max?: number; /** How wide it may grow before it's cut. */ width?: string } = $props();
	const long = $derived(text.length > max);
</script>

<span class={["block truncate", width, tone === "error" && "text-destructive"]} title={long ? text : undefined}>{text}</span>
