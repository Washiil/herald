<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { live } from "#lib/live.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { TONE_DOT, type Tone } from "#lib/tones.ts";

	/**
	 * Whether the panel sees Herald live, as a dot and a word: online while its event stream is up and Herald is logged in
	 * to Discord, offline when Herald isn't, reconnecting while the stream is down (pages may be out of date until it's back).
	 */
	const overview = createQuery(() => queries.overview());
	const status = $derived.by((): { tone: Tone; label: string; title: string } => {
		if (!live.connected) return { tone: "warning", label: "Reconnecting…", title: "The live stream dropped; reconnecting. Pages may be out of date." };
		if (overview.data?.health.ready === false) return { tone: "danger", label: "Offline", title: "Herald isn't connected to Discord." };
		return { tone: "success", label: "Online", title: "Herald is connected to Discord, and updates arrive as they happen." };
	});
</script>

<span class="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap text-muted-foreground" role="status" aria-live="polite" title={status.title}>
	<span class={["size-1.5 shrink-0 rounded-full", TONE_DOT[status.tone], !live.connected && "animate-pulse"]}></span>
	{status.label}
</span>
