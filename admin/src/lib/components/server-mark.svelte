<script lang="ts">
	import Box from "@lucide/svelte/icons/box";
	import type { FleetServer, WorkerStatus } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import { initials } from "#lib/people.ts";
	import { TONE_DOT } from "#lib/tones.ts";
	import { cn } from "#lib/utils.js";

	/** Discord has no image for guilds without an uploaded icon. Keep the worker dot outside the clipped tile. */
	let { server, status, class: className }: {
		server: Pick<FleetServer, "name" | "icon"> | null | undefined;
		status?: WorkerStatus;
		class?: string;
	} = $props();
	const letters = $derived(initials(server?.name ?? ""));
	let failed = $state<string>();
</script>

<span class={cn("relative flex size-8 @container shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground", className)} aria-hidden="true">
	{#if server?.icon && server.icon !== failed}
		{@const src = server.icon}
		<img {src} alt="" referrerpolicy="no-referrer" class="size-full rounded-[inherit] object-cover" onerror={() => (failed = src)} />
	{:else if letters !== "?"}
		<span class="text-[42cqw] leading-none font-semibold text-foreground/80">{letters}</span>
	{:else}
		<Box class="size-[55%]!" strokeWidth={1.75} />
	{/if}
	{#if status}
		<span class={["absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-(--mark-ring,var(--sidebar))", TONE_DOT[lookOf({ kind: "worker", status }).tone]]}></span>
	{/if}
</span>
