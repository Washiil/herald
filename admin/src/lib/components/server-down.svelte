<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import Box from "@lucide/svelte/icons/box";
	import Boxes from "@lucide/svelte/icons/boxes";
	import type { FleetServer, WorkerStatus } from "$api";
	import EmptyState from "#lib/components/empty-state.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import WorkerActions from "#lib/components/worker-actions.svelte";

	/**
	 * What a page shows while its server's worker isn't running: what it's doing and why there's nothing to show, with (for
	 * the monarch) starting it and the Guilds page, (for a courtier) switching server. The page shows again once it runs.
	 */
	let { server, status }: { server: FleetServer; status: Exclude<WorkerStatus, "running"> } = $props();

	const COPY = $derived<Record<typeof status, { title: string; text: string }>>({
		starting: { title: `Starting ${server.name}…`, text: "Its worker is starting up. This page opens as soon as it's ready." },
		stopped: { title: `${server.name} is stopped`, text: "Its worker is stopped: Herald doesn't answer there and its tasks are paused until it's started again." },
		crashed: { title: `${server.name}'s worker crashed`, text: "Herald retries a crashed worker a few times, waiting longer each time, then leaves it until it's started again." },
		unavailable: { title: `${server.name} isn't available`, text: "Discord hasn't sent this server yet or it's in an outage, or you're no longer in its court." },
	});
	const copy = $derived(COPY[status]);
</script>

<div class="flex flex-1 items-center justify-center">
	<EmptyState icon={Box} title={copy.title} class="py-24">
		{copy.text}
		{#snippet actions()}
			<MonarchOnly>
				<WorkerActions server={{ ...server, status }} size="default" />
				<Button variant="outline" href={scopedPath("/guilds")}><Boxes /> Guilds</Button>
				{#snippet fallback()}<span class="text-xs text-muted-foreground">Switch server from the sidebar, or ask the monarch to start it.</span>{/snippet}
			</MonarchOnly>
		{/snippet}
	</EmptyState>
</div>