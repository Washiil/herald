<script lang="ts">
	import Box from "@lucide/svelte/icons/box";
	import type { WorkerStatus } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import { TONE_DOT } from "#lib/tones.ts";
	import { cn } from "#lib/utils.js";

	/**
	 * A server's mark: its Discord icon or a box in a square tile, sized by `class`, with its worker's status as a
	 * dot in the corner if given, ringed in --mark-ring (the sidebar's colour unless what it sits on sets another).
	 */
	let failed = $state<string>();
	let { icon, status, class: className }: { icon?: string | null; status?: WorkerStatus; class?: string } = $props();
</script>

<span class={cn("relative flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground", className)} aria-hidden="true">
	{#if icon && icon !== failed}
		{@const src = icon}
		<img {src} alt="" class="size-full rounded-[inherit] object-cover" onerror={() => (failed = src)} />
	{:else}
		<Box class="size-[55%]!" strokeWidth={1.75} />
	{/if}
	{#if status}
		<span class={["absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-(--mark-ring,var(--sidebar))", TONE_DOT[lookOf({ kind: "worker", status }).tone]]}></span>
	{/if}
</span>
