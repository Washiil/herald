<script lang="ts">
	import { live } from "#lib/live.svelte.ts";
	import { TONE_BADGE, TONE_DOT } from "#lib/tones.ts";

	/** Whether the live event stream is up: green when it is, amber while it reconnects. */
	const tone = $derived(live.connected ? "success" : "warning");
</script>

<span
	class={["inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs font-medium", TONE_BADGE[tone]]}
	role="status"
	aria-live="polite"
	title={live.connected ? "Updates arrive as they happen." : "The live stream dropped; reconnecting. Pages may be out of date."}
>
	<span class={["size-1.5 rounded-full", TONE_DOT[tone], !live.connected && "animate-pulse"]}></span>
	{live.connected ? "Live" : "Reconnecting…"}
</span>
