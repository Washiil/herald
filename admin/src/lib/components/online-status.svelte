<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import { lookOf, WORKER_HINT } from "#lib/badges.ts";
	import { openStatus } from "#lib/guild.ts";
	import { live } from "#lib/live.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { TONE_DOT, type Tone } from "#lib/tones.ts";

	/**
	 * Whether the panel sees Herald live in the open server, as a dot and a word: what its worker is doing when it isn't
	 * running (stopped, crashed…); else online while its event stream is up and Herald is logged in to Discord, offline when
	 * Herald isn't, reconnecting while the stream is down (pages may be out of date until it's back).
	 */
	const fleet = createQuery(() => queries.fleet());
	const worker = $derived(openStatus(fleet.data, page.data.guild));
	const overview = createQuery(() => ({ ...queries.overview(), enabled: worker === "running" }));
	const status = $derived.by((): { tone: Tone; label: string; title: string } => {
		if (worker && worker !== "running") return { ...lookOf({ kind: "worker", status: worker }), title: WORKER_HINT[worker] };
		if (!live.connected) return { tone: "warning", label: "Reconnecting…", title: "The live stream dropped; reconnecting. Pages may be out of date." };
		if (overview.data?.health.ready === false) return { tone: "danger", label: "Offline", title: "Herald isn't connected to Discord." };
		return { tone: "success", label: "Online", title: "Herald is connected to Discord, and updates arrive as they happen." };
	});
</script>

<span class="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap text-muted-foreground" role="status" aria-live="polite" title={status.title}>
	<span class={["size-1.5 shrink-0 rounded-full", TONE_DOT[status.tone], (!live.connected || worker === "starting") && "animate-pulse"]}></span>
	{status.label}
</span>
